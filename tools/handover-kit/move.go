package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"time"
)

// rehearse --move answers one question with a run instead of an argument:
//
//	"If we move the database to another server, do the screens that are paired
//	 today stay paired - or does somebody have to add them all again?"
//
// It builds a stand-in for today's platform on this machine (an API, a
// PostgreSQL made to look like production's, Redis), pairs a screen through the
// real endpoints, then performs the move exactly as the runbook says - stop the
// old API, `db copy` into a second, empty PostgreSQL owned by an ordinary role,
// boot a second API there with the SAME secrets and an EMPTY Redis - and
// presents the screen's old credential to the new API.
//
// It also runs the two ways the move goes wrong, so a pass means something:
// the database role that makes every screen look deleted, and the regenerated
// secret that really does unpair the fleet.
//
// Everything is generated for the run and removed with it. No production
// credential, row or host is involved.

func (r *rehearsal) start(name string, args ...string) error {
	full := append([]string{"run", "-d", "--name", name, "--network", r.net, "--label", "venueos.handover.rehearsal=" + r.id}, args...)
	_, err := docker(full...)
	r.extra = append(r.extra, name)
	return err
}

func (r *rehearsal) startAPI(name string, port int, env map[string]string) (time.Duration, error) {
	args := []string{"-p", fmt.Sprintf("127.0.0.1:%d:8080", port)}
	for k, v := range env {
		args = append(args, "-e", k+"="+v)
	}
	args = append(args, r.opt.Image)
	began := time.Now()
	if err := r.start(name, args...); err != nil {
		return 0, err
	}
	root := fmt.Sprintf("http://127.0.0.1:%d", port)
	c := newHTTPClient(5*time.Second, false)
	ok := waitFor(r.opt.BootTimeout, func() bool {
		if state, _ := docker("inspect", "--format", "{{.State.Running}}", name); state != "true" {
			return true
		}
		h, _, err := getHealth(c, root, "/api/v1/health/started")
		return err == nil && h.httpCode == 200
	})
	state, _ := docker("inspect", "--format", "{{.State.Running}} {{.State.ExitCode}}", name)
	if !ok || !strings.HasPrefix(state, "true") {
		logs, _ := exec.Command("docker", "logs", "--tail", "25", name).CombinedOutput()
		return 0, fmt.Errorf("container state: %s\n%s", state, redactSecrets(string(logs), env))
	}
	return time.Since(began).Round(time.Second), nil
}

func callJSON(c *http.Client, method, url, bearer string, body interface{}) (int, map[string]interface{}, error) {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, url, rd)
	if err != nil {
		return 0, nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	resp, err := c.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	var out map[string]interface{}
	_ = json.Unmarshal(raw, &out)
	return resp.StatusCode, out, nil
}

func str(m map[string]interface{}, k string) string {
	if v, ok := m[k].(string); ok {
		return v
	}
	return ""
}

// Makes the stand-in database look like production's in the one way that bites
// in a move: row-level security enabled on every table with no policy, and the
// platform's event trigger that enables it on new tables.
const mimicProductionSQL = `
do $$ declare r record; begin
  for r in select tablename from pg_tables where schemaname='public' loop
    execute format('alter table public.%I enable row level security', r.tablename);
  end loop; end $$;
create function public.rls_auto_enable() returns event_trigger language plpgsql security definer as $f$
declare r record; begin
  for r in select * from pg_event_trigger_ddl_commands() where command_tag='CREATE TABLE' and schema_name='public' loop
    execute format('alter table %s enable row level security', r.object_identity);
  end loop; end $f$;
create event trigger ensure_rls on ddl_command_end execute function public.rls_auto_enable();`

func runMoveRehearsal(rep *Report, opt rehearseOptions) {
	if opt.BootTimeout <= 0 {
		opt.BootTimeout = 8 * time.Minute
	}
	if osType, err := docker("version", "--format", "{{.Server.Os}}"); err != nil || osType != "linux" {
		rep.fail("mv.docker", "Docker runs Linux containers", "engine: "+osType+" "+errString(err), "Start Docker (Linux-container mode), then run this again.")
		return
	}
	for _, img := range []string{opt.Image, opt.PostgresImage, opt.RedisImage} {
		if _, err := docker("image", "inspect", "--format", "{{.Id}}", img); err != nil {
			fmt.Printf("  pulling %s ...\n", img)
			if _, err := docker("pull", "-q", img); err != nil {
				rep.fail("mv.image", "Image "+img, "not present here and could not be pulled: "+err.Error(), "Build the API image from the repository first:  docker build -t venueos-api .")
				return
			}
		}
	}
	r := &rehearsal{id: randomHex(4), opt: opt, rep: rep}
	r.net = "venueos-rehearsal-" + r.id
	pgA, pgB, rdA, rdB := r.net+"-old-pg", r.net+"-new-pg", r.net+"-old-redis", r.net+"-new-redis"
	apiA, apiB, apiC := r.net+"-old-api", r.net+"-new-api", r.net+"-control-api"
	if !opt.Keep {
		defer r.cleanup()
	}
	if _, err := docker("network", "create", "--label", "venueos.handover.rehearsal="+r.id, r.net); err != nil {
		rep.fail("mv.net", "Create a private network", err.Error(), "")
		return
	}
	psql := func(container, db, sql string) (string, error) {
		cmd := exec.Command("docker", "exec", "-i", container, "psql", "-U", "postgres", "-d", db, "-h", "127.0.0.1", "-v", "ON_ERROR_STOP=1", "-q", "-At")
		cmd.Stdin = strings.NewReader(sql)
		out, err := cmd.CombinedOutput()
		if err != nil {
			return strings.TrimSpace(string(out)), fmt.Errorf("%s", clip(strings.TrimSpace(string(out)), 300))
		}
		return strings.TrimSpace(string(out)), nil
	}

	// --- today's platform, in miniature -------------------------------------
	pwA, pwB, pwApp, pwOther := randomHex(12), randomHex(12), randomHex(12), randomHex(12)
	_ = r.start(pgA, "-e", "POSTGRES_PASSWORD="+pwA, "-e", "POSTGRES_DB=venueos", opt.PostgresImage)
	_ = r.start(pgB, "-e", "POSTGRES_PASSWORD="+pwB, opt.PostgresImage)
	_ = r.start(rdA, opt.RedisImage, "redis-server", "--maxmemory-policy", "noeviction")
	ready := waitFor(90*time.Second, func() bool {
		_, e1 := docker("exec", pgA, "pg_isready", "-U", "postgres", "-h", "127.0.0.1")
		_, e2 := docker("exec", pgB, "pg_isready", "-U", "postgres", "-h", "127.0.0.1")
		return e1 == nil && e2 == nil
	})
	if !ready {
		rep.fail("mv.pg", "Start two PostgreSQL servers", "they did not become ready in 90 s", "")
		return
	}
	time.Sleep(2 * time.Second) // the image restarts the server once after its first-run setup

	carried := map[string]string{ // the secrets a move must carry unchanged
		"JWT_SECRET": randomHex(32), "SESSION_SECRET": randomHex(32), "DEVICE_SECRET_KEY": randomHex(32), "DEVICE_JWT_SECRET": randomHex(32),
	}
	apiEnv := func(dbURL, redis, origin string, override map[string]string) map[string]string {
		env := map[string]string{"NODE_ENV": "production", "PORT": "8080", "DATABASE_URL": dbURL, "DIRECT_URL": dbURL,
			"REDIS_URL": "redis://" + redis + ":6379", "ALLOWED_ORIGINS": origin, "APP_PUBLIC_URL": origin,
			"TRUSTED_PROXY_HOPS": "1", "GIT_COMMIT_SHA": rehearsalCommit}
		for k, v := range carried {
			env[k] = v
		}
		for k, v := range override {
			env[k] = v
		}
		return env
	}
	urlA := "postgresql://postgres:" + pwA + "@" + pgA + ":5432/venueos"
	fmt.Println("  starting the stand-in for today's platform (the API builds its database) ...")
	// Sign-up is closed unless an API opens it; the rehearsal makes its administrator that way.
	took, err := r.startAPI(apiA, opt.Port, apiEnv(urlA+"?connection_limit=10&pool_timeout=20", rdA, "https://old.rehearsal.venueos.invalid", map[string]string{"SIGNUP_OPEN": "1"}))
	if err != nil {
		rep.fail("mv.old", "Today's platform, in miniature", err.Error(), "")
		return
	}
	if _, err := psql(pgA, "venueos", mimicProductionSQL); err != nil {
		rep.fail("mv.old", "Today's platform, in miniature", "could not enable row-level security as production has it: "+err.Error(), "")
		return
	}
	rep.pass("mv.old", "Today's platform, in miniature", fmt.Sprintf("API on database A after %s; row-level security enabled on every table with no policy, as in production", took))

	// --- pair a screen the way a real one is paired --------------------------
	c := newHTTPClient(20*time.Second, false)
	rootA := fmt.Sprintf("http://127.0.0.1:%d", opt.Port)
	email, password, fp := "owner@rehearsal.venueos.invalid", "Rehearsal-"+randomHex(6)+"-Aa1!", "move-rehearsal-"+randomHex(6)
	code, signup, err := callJSON(c, "POST", rootA+"/api/v1/signup", "", map[string]string{"districtName": "Move Rehearsal", "adminEmail": email, "password": password, "vertical": "k12"})
	admin := str(signup, "access_token")
	if err != nil || admin == "" {
		rep.fail("mv.pair", "Pair a screen through the real endpoints", fmt.Sprintf("sign-up answered HTTP %d %s", code, errString(err)), "")
		return
	}
	_, reg, _ := callJSON(c, "POST", rootA+"/api/v1/screens/register", "", map[string]string{"deviceFingerprint": fp, "resolution": "1920x1080", "osInfo": "Android 11"})
	screenID, pairingCode, bootstrap := str(reg, "screenId"), str(reg, "pairingCode"), str(reg, "deviceToken")
	pairStatus, _, _ := callJSON(c, "POST", rootA+"/api/v1/screens/pair", admin, map[string]string{"pairingCode": pairingCode, "name": "Rehearsal screen"})
	_, renew, _ := callJSON(c, "POST", rootA+"/api/v1/screens/register", "", map[string]string{"deviceFingerprint": fp, "priorDeviceToken": bootstrap})
	token := str(renew, "deviceToken")
	manifestURL := "/api/v1/screens/" + screenID + "/manifest"
	before, _, _ := callJSON(c, "GET", rootA+manifestURL, token, nil)
	if screenID == "" || pairStatus >= 300 || token == "" || before != 200 {
		rep.fail("mv.pair", "Pair a screen through the real endpoints", fmt.Sprintf("register -> screen %q, pair -> HTTP %d, manifest -> HTTP %d", clip(screenID, 8), pairStatus, before), "")
		return
	}
	rep.pass("mv.pair", "Pair a screen through the real endpoints", "device registers, an administrator claims its code, the device receives its long-lived credential and fetches its manifest (HTTP 200)")

	// --- the move ------------------------------------------------------------
	if _, err := psql(pgB, "postgres", fmt.Sprintf(`create role venueos_app login password '%s'; create role venueos_other login password '%s'; create database venueos_new owner venueos_app;`, pwApp, pwOther)); err != nil {
		rep.fail("mv.new_db", "An empty database on the new server", err.Error(), "")
		return
	}
	rep.pass("mv.new_db", "An empty database on the new server", "owned by an ordinary role - no superuser is used for the copy or by the application")
	_, _ = docker("stop", apiA)
	rep.info("mv.stop", "The old API is stopped before the final copy", "as at a real cut-over: nothing can be written between the dump and the switch")

	work, err := os.MkdirTemp("", "venueos-move-")
	if err != nil {
		rep.fail("mv.work", "Working folder", err.Error(), "")
		return
	}
	defer os.RemoveAll(work)
	urlB := "postgresql://venueos_app:" + pwApp + "@" + pgB + ":5432/venueos_new"
	failedBefore := rep.count(Fail)
	runDBCopy(rep, dbOptions{fromURL: urlA, toURL: urlB, PGImage: opt.PostgresImage, Network: r.net, WorkDir: work})
	if rep.count(Fail) > failedBefore {
		return
	}

	// --- trap 1: the role that makes every screen look deleted ---------------
	_, _ = psql(pgB, "venueos_new", `grant usage on schema public to venueos_other; grant all on all tables in schema public to venueos_other;`)
	seen, _ := docker("run", "--rm", "--network", r.net, "-e", "PGPASSWORD="+pwOther, opt.PostgresImage, "psql", "-h", pgB, "-U", "venueos_other", "-d", "venueos_new", "-Atc", "select count(*) from screens")
	owner, _ := docker("run", "--rm", "--network", r.net, "-e", "PGPASSWORD="+pwApp, opt.PostgresImage, "psql", "-h", pgB, "-U", "venueos_app", "-d", "venueos_new", "-Atc", "select count(*) from screens")
	if seen == "0" && owner != "0" && owner != "" {
		rep.pass("mv.trap_role", "Trap reproduced: the wrong database role sees no screens", fmt.Sprintf("a second role with every privilege granted reads %s of %s screens, because row-level security travels with the data. The application must connect as the tables' owner; `db copy` checks this.", seen, owner))
	} else {
		rep.warn("mv.trap_role", "Trap: the wrong database role", fmt.Sprintf("expected 0 rows for a non-owner role, saw %q (owner sees %q)", seen, owner), "")
	}

	// --- the new platform ----------------------------------------------------
	_ = r.start(rdB, opt.RedisImage, "redis-server", "--maxmemory-policy", "noeviction")
	portB := freePort(opt.Port + 1)
	rootB := fmt.Sprintf("http://127.0.0.1:%d", portB)
	const newOrigin = "https://new.rehearsal.venueos.invalid"
	fmt.Println("  starting the API on the new database, with the same secrets and an empty Redis ...")
	took, err = r.startAPI(apiB, portB, apiEnv(urlB+"?connection_limit=10&pool_timeout=20", rdB, newOrigin, nil))
	if err != nil {
		rep.fail("mv.new_boot", "The API boots on the copied database", err.Error(), "")
		return
	}
	logs, _ := exec.Command("docker", "logs", apiB).CombinedOutput()
	detail := fmt.Sprintf("deploy gate passed after %s", took)
	if strings.Contains(string(logs), "No pending migrations") {
		detail += "; the boot-time migration step found nothing to apply"
	}
	rep.pass("mv.new_boot", "The API boots on the copied database", detail)

	after, _, _ := callJSON(c, "GET", rootB+manifestURL, token, nil)
	_, again, _ := callJSON(c, "POST", rootB+"/api/v1/screens/register", "", map[string]string{"deviceFingerprint": fp, "priorDeviceToken": token})
	paired, _ := again["paired"].(bool)
	rePair, _ := again["requiresRePair"].(bool)
	switch {
	case after != 200:
		rep.fail("mv.screen", "The screen is still paired after the move", fmt.Sprintf("its credential from before the move got HTTP %d from the new API", after),
			"The screen would need pairing again. This must pass before any real move.")
	case !paired || rePair || str(again, "pairingCode") != "":
		rep.fail("mv.screen", "The screen is still paired after the move", "the manifest was served, but re-registration asked for a new pairing", "")
	default:
		rep.pass("mv.screen", "The screen is still paired after the move", "the credential issued BEFORE the move fetched its manifest from the NEW API (HTTP 200), and re-registration answered paired with no pairing code - new database server, new database role, empty Redis, different web origin")
	}
	login, _, _ := callJSON(c, "POST", rootB+"/api/v1/auth/login", "", map[string]string{"email": email, "password": password})
	if login == 200 || login == 201 {
		rep.pass("mv.login", "The operator's account still signs in", "same email and password, against the copied database")
	} else {
		rep.fail("mv.login", "The operator's account still signs in", fmt.Sprintf("HTTP %d", login), "")
	}
	runVerify(rep, verifyOptions{API: rootB, CORSOrigin: newOrigin, ExpectCommit: rehearsalCommit, Timeout: 10 * time.Second})

	// --- trap 2: the regenerated secret --------------------------------------
	_, _ = docker("rm", "-f", "-v", apiB)
	fmt.Println("  control: the same database, but with DEVICE_JWT_SECRET regenerated ...")
	if _, err := r.startAPI(apiC, portB, apiEnv(urlB+"?connection_limit=10&pool_timeout=20", rdB, newOrigin, map[string]string{"DEVICE_JWT_SECRET": randomHex(32)})); err != nil {
		rep.warn("mv.trap_secret", "Control: a regenerated device secret", "the control API did not start: "+clip(err.Error(), 200), "")
		return
	}
	control, _, _ := callJSON(c, "GET", rootB+manifestURL, token, nil)
	if control == 401 {
		rep.pass("mv.trap_secret", "Trap reproduced: a regenerated DEVICE_JWT_SECRET unpairs the screen", "same data, new secret: the same credential is refused (HTTP 401). This is the mistake that would mean adding every screen again - and why `env compare` exists.")
	} else {
		rep.fail("mv.trap_secret", "Control: a regenerated DEVICE_JWT_SECRET must refuse the old credential", fmt.Sprintf("HTTP %d", control), "The rehearsal cannot tell a working move from a broken one. Report this.")
	}
	if opt.Keep {
		rep.info("mv.keep", "Left running (--keep)", rootB+" - remove with: venueos-handover rehearse --cleanup")
	}
}
