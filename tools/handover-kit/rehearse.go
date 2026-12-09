package main

import (
	"bytes"
	"fmt"
	"net"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// rehearse proves, on the machine it runs on, that a given API image boots as
// production does: against an EMPTY throwaway PostgreSQL and Redis, with
// secrets generated for this run and discarded with it. It never sees a
// production credential or a production row.
//
// What it proves: the image starts on this host, every migration in the image
// applies to this PostgreSQL version, the audit log refuses to be emptied, the
// alert path reports healthy, and a WebSocket upgrade reaches the gateway.
// What it does not: storage, mail, payments, or anything on real glass.

type rehearseOptions struct {
	Image         string
	PostgresImage string
	RedisImage    string
	Port          int
	Keep          bool
	BootTimeout   time.Duration
}

type rehearsal struct {
	id  string
	net string
	pg  string
	rds string
	api string
	opt rehearseOptions
	rep *Report
	// extra holds every other container a rehearsal started (the move rehearsal runs several).
	extra []string
}

func docker(args ...string) (string, error) {
	cmd := exec.Command("docker", args...)
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	err := cmd.Run()
	if err != nil {
		msg := strings.TrimSpace(errb.String())
		if msg == "" {
			msg = err.Error()
		}
		return strings.TrimSpace(out.String()), fmt.Errorf("%s", clip(msg, 300))
	}
	return strings.TrimSpace(out.String()), nil
}

func (r *rehearsal) cleanup() {
	for _, c := range append([]string{r.api, r.rds, r.pg}, r.extra...) {
		if c != "" {
			_, _ = docker("rm", "-f", "-v", c)
		}
	}
	if r.net != "" {
		_, _ = docker("network", "rm", r.net)
	}
}

// cleanupAllRehearsals removes anything an interrupted run left behind.
func cleanupAllRehearsals() (int, error) {
	ids, err := docker("ps", "-aq", "--filter", "label=venueos.handover.rehearsal")
	if err != nil {
		return 0, err
	}
	n := 0
	for _, id := range strings.Fields(ids) {
		if _, err := docker("rm", "-f", "-v", id); err == nil {
			n++
		}
	}
	nets, _ := docker("network", "ls", "-q", "--filter", "label=venueos.handover.rehearsal")
	for _, id := range strings.Fields(nets) {
		_, _ = docker("network", "rm", id)
	}
	return n, nil
}

func runRehearse(rep *Report, opt rehearseOptions) {
	if opt.BootTimeout <= 0 {
		opt.BootTimeout = 8 * time.Minute
	}
	if _, err := exec.LookPath("docker"); err != nil {
		rep.fail("rh.docker", "Docker is available", "the docker command is not on this machine", "Install Docker Desktop (Windows, macOS) or Docker Engine (Linux), then run this again.")
		return
	}
	if osType, err := docker("version", "--format", "{{.Server.Os}}"); err != nil {
		rep.fail("rh.docker", "Docker is available", "no engine answered: "+err.Error(), "Start Docker, then run this again.")
		return
	} else if osType != "linux" {
		rep.fail("rh.docker", "Docker runs Linux containers", "engine reports "+osType, "In Docker Desktop choose 'Switch to Linux containers'.")
		return
	}

	r := &rehearsal{id: randomHex(4), opt: opt, rep: rep}
	r.net = "venueos-rehearsal-" + r.id
	r.pg, r.rds, r.api = r.net+"-pg", r.net+"-redis", r.net+"-api"
	label := "venueos.handover.rehearsal=" + r.id
	if !opt.Keep {
		defer r.cleanup()
	}

	// --- images -------------------------------------------------------------
	for _, img := range []string{opt.Image, opt.PostgresImage, opt.RedisImage} {
		if _, err := docker("image", "inspect", "--format", "{{.Id}}", img); err != nil {
			fmt.Printf("  pulling %s ...\n", img)
			if _, err := docker("pull", "-q", img); err != nil {
				fix := "Check the name, and that this machine can reach the registry."
				if img == opt.Image {
					fix = "Build it from a checkout of the repository first:  docker build -t " + img + " .   (or pass --image with the registry name your pipeline pushes)."
				}
				rep.fail("rh.image", "Image "+img, "not present here and could not be pulled: "+err.Error(), fix)
				return
			}
		}
	}
	created, _ := docker("image", "inspect", "--format", "{{.Created}}", opt.Image)
	rep.pass("rh.image", "API image is present", opt.Image+" (built "+clip(created, 19)+")")

	if _, err := docker("network", "create", "--label", label, r.net); err != nil {
		rep.fail("rh.net", "Create a private network", err.Error(), "")
		return
	}

	// --- PostgreSQL ---------------------------------------------------------
	pgPass := randomHex(16)
	if _, err := docker("run", "-d", "--name", r.pg, "--network", r.net, "--label", label,
		"-e", "POSTGRES_PASSWORD="+pgPass, "-e", "POSTGRES_DB=venueos", opt.PostgresImage); err != nil {
		rep.fail("rh.pg", "Start an empty PostgreSQL", err.Error(), "")
		return
	}
	if !waitFor(90*time.Second, func() bool {
		_, err := docker("exec", r.pg, "pg_isready", "-U", "postgres", "-d", "venueos", "-h", "127.0.0.1")
		return err == nil
	}) {
		rep.fail("rh.pg", "Start an empty PostgreSQL", "it did not become ready in 90 s", "")
		return
	}
	pgVersion, _ := r.psql("show server_version")
	rep.pass("rh.pg", "Empty PostgreSQL started", "server "+pgVersion+" from "+opt.PostgresImage)

	// --- Redis --------------------------------------------------------------
	redisPass := randomHex(16)
	if _, err := docker("run", "-d", "--name", r.rds, "--network", r.net, "--label", label, opt.RedisImage,
		"redis-server", "--requirepass", redisPass, "--maxmemory-policy", "noeviction"); err != nil {
		rep.fail("rh.redis", "Start Redis", err.Error(), "")
		return
	}
	rep.pass("rh.redis", "Redis started", opt.RedisImage+", password set, maxmemory-policy noeviction")

	// --- the API, configured as production ----------------------------------
	dbURL := "postgresql://postgres:" + pgPass + "@" + r.pg + ":5432/venueos?connection_limit=10&pool_timeout=20"
	env := map[string]string{
		"NODE_ENV":           "production",
		"PORT":               "8080",
		"DATABASE_URL":       dbURL,
		"DIRECT_URL":         dbURL,
		"REDIS_URL":          "redis://default:" + redisPass + "@" + r.rds + ":6379",
		"ALLOWED_ORIGINS":    rehearsalOrigin,
		"APP_PUBLIC_URL":     rehearsalOrigin,
		"TRUSTED_PROXY_HOPS": "1",
		// Railway injects the commit by itself; every other host must be told. The
		// rehearsal proves the image honours it.
		"GIT_COMMIT_SHA":    rehearsalCommit,
		"JWT_SECRET":        randomHex(32),
		"SESSION_SECRET":    randomHex(32),
		"DEVICE_SECRET_KEY": randomHex(32),
		"DEVICE_JWT_SECRET": randomHex(32),
	}
	args := []string{"run", "-d", "--name", r.api, "--network", r.net, "--label", label,
		"-p", fmt.Sprintf("127.0.0.1:%d:8080", opt.Port)}
	for k, v := range env {
		args = append(args, "-e", k+"="+v)
	}
	args = append(args, opt.Image)
	started := time.Now()
	if _, err := docker(args...); err != nil {
		rep.fail("rh.api", "Start the API container", err.Error(), "If the port is taken, pass --port.")
		return
	}
	root := fmt.Sprintf("http://127.0.0.1:%d", opt.Port)
	fmt.Printf("  the API is applying its migrations to the empty database (this takes a minute or two) ...\n")
	c := newHTTPClient(5*time.Second, false)
	ok := waitFor(opt.BootTimeout, func() bool {
		if state, _ := docker("inspect", "--format", "{{.State.Running}}", r.api); state != "true" {
			return true // it exited: stop waiting and report below
		}
		h, _, err := getHealth(c, root, "/api/v1/health/started")
		return err == nil && h.httpCode == 200
	})
	state, _ := docker("inspect", "--format", "{{.State.Running}} {{.State.ExitCode}}", r.api)
	if !ok || !strings.HasPrefix(state, "true") {
		logs, _ := exec.Command("docker", "logs", "--tail", "25", r.api).CombinedOutput()
		rep.fail("rh.boot", "The API boots as production", "container state: "+state+"\n"+redactSecrets(string(logs), env),
			"The last lines of the container's log are above. A migration that fails here would fail the same way on the new host.")
		return
	}
	rep.pass("rh.boot", "The API boots as production", fmt.Sprintf("deploy gate /api/v1/health/started answered 200 after %s", time.Since(started).Round(time.Second)))

	// --- what the boot left in the database ---------------------------------
	inImage, err1 := docker("exec", r.api, "sh", "-c", "ls -1 packages/database/prisma/migrations | grep -vc migration_lock.toml")
	applied, err2 := r.psql(`select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null`)
	pending, _ := r.psql(`select count(*) from _prisma_migrations where finished_at is null`)
	switch {
	case err1 != nil || err2 != nil:
		rep.warn("rh.migrations", "Every migration applied", "could not count: "+errString(err1)+" "+errString(err2), "")
	case inImage != applied || pending != "0":
		rep.fail("rh.migrations", "Every migration applied", fmt.Sprintf("%s in the image, %s applied, %s unfinished", inImage, applied, pending),
			"The schema on a new empty database would be incomplete.")
	default:
		rep.pass("rh.migrations", "Every migration in the image applied to an empty database", fmt.Sprintf("%s of %s on PostgreSQL %s", applied, inImage, pgVersion))
	}
	tables, _ := r.psql(`select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'`)
	rep.info("rh.tables", "Tables created", tables+" in schema public")

	// The audit log must refuse to be emptied - on THIS database engine.
	trig, _ := r.psql(`select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relname='audit_logs' and not t.tgisinternal`)
	_, truncErr := r.psql(`truncate table audit_logs`)
	switch {
	case trig == "0" || trig == "":
		rep.fail("rh.audit", "The audit log is append-only", "no protecting trigger exists on audit_logs", "The record of who triggered an alert must be immutable. Do not go live on a database where this fails.")
	case truncErr == nil:
		rep.fail("rh.audit", "The audit log is append-only", "TRUNCATE audit_logs succeeded", "The triggers exist but did not stop it. Do not go live on a database where this fails.")
	default:
		rep.pass("rh.audit", "The audit log is append-only", trig+" protecting triggers; an attempt to empty the table was refused by the database")
	}

	// --- the same black-box checks used against a real deployment -----------
	runVerify(rep, verifyOptions{API: root, CORSOrigin: rehearsalOrigin, ExpectCommit: rehearsalCommit, Timeout: 10 * time.Second})

	if opt.Keep {
		rep.info("rh.keep", "Left running (--keep)", root+" - remove with: venueos-handover rehearse --cleanup")
	}
}

const rehearsalOrigin = "https://rehearsal.venueos.invalid"

// Not a real commit: the rehearsal sets GIT_COMMIT_SHA to this and expects the
// health answer to echo it, which proves the mechanism a new platform must use.
const rehearsalCommit = "0000000rehearsal0000000000000000000000000"

func (r *rehearsal) psql(sql string) (string, error) {
	return docker("exec", r.pg, "psql", "-U", "postgres", "-d", "venueos", "-h", "127.0.0.1", "-v", "ON_ERROR_STOP=1", "-Atc", sql)
}

func waitFor(total time.Duration, cond func() bool) bool {
	deadline := time.Now().Add(total)
	for time.Now().Before(deadline) {
		if cond() {
			return true
		}
		time.Sleep(2 * time.Second)
	}
	return false
}

// redactSecrets removes every value this run generated from text about to be
// shown, so a log line that echoes configuration cannot leak one.
func redactSecrets(s string, env map[string]string) string {
	for k, v := range env {
		if len(v) >= 16 {
			s = strings.ReplaceAll(s, v, "<"+k+">")
		}
	}
	lines := strings.Split(strings.TrimSpace(s), "\n")
	for i, l := range lines {
		lines[i] = clip(l, 200)
	}
	return strings.Join(lines, "\n")
}

func freePort(preferred int) int {
	if ln, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(preferred)); err == nil {
		ln.Close()
		return preferred
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return preferred
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port
}
