package main

import (
	"crypto/sha1"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// --- helpers -----------------------------------------------------------------

func quiet(command string) *Report {
	r := newReport(command, "")
	r.live = nil
	return r
}

func status(r *Report, id string) (Status, bool) {
	for _, x := range r.Results {
		if x.ID == id {
			return x.Status, true
		}
	}
	return 0, false
}

func mustStatus(t *testing.T, r *Report, id string, want Status) {
	t.Helper()
	got, ok := status(r, id)
	if !ok {
		t.Fatalf("no result %q; have: %s", id, ids(r))
	}
	if got != want {
		t.Fatalf("%s: got %s, want %s (%s)", id, got, want, detail(r, id))
	}
}

func mustAbsent(t *testing.T, r *Report, id string) {
	t.Helper()
	if st, ok := status(r, id); ok {
		t.Fatalf("%s should not be reported, got %s (%s)", id, st, detail(r, id))
	}
}

func ids(r *Report) string {
	var s []string
	for _, x := range r.Results {
		s = append(s, x.ID+"="+x.Status.String())
	}
	return strings.Join(s, " ")
}

func detail(r *Report, id string) string {
	for _, x := range r.Results {
		if x.ID == id {
			return x.Title + " | " + x.Detail
		}
	}
	return ""
}

func writeEnv(t *testing.T, lines ...string) *EnvFile {
	t.Helper()
	p := filepath.Join(t.TempDir(), "test.env")
	if err := os.WriteFile(p, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	ef, err := parseEnvFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return ef
}

const hex64 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

// A complete, correct production file for a compute-only move.
func goodEnv() []string {
	return []string{
		"NODE_ENV=production",
		"DATABASE_URL=postgresql://u:p@aws-1-us-east-1.pooler.supabase.com:5432/postgres?connection_limit=10&pool_timeout=20&sslaccept=strict&sslcert=/etc/ssl/venueos/supabase-prod-ca-2021.crt",
		"DIRECT_URL=postgresql://u:p@aws-1-us-east-1.pooler.supabase.com:5432/postgres",
		"ALLOWED_ORIGINS=https://venue-os.app",
		"JWT_SECRET=" + strings.Repeat("a", 64),
		"SESSION_SECRET=" + strings.Repeat("b", 64),
		"DEVICE_SECRET_KEY=" + hex64,
		"DEVICE_JWT_SECRET=" + strings.Repeat("d", 64),
		"REDIS_URL=redis://default:pw@redis.internal:6379",
		"SUPABASE_URL=https://bhdaxzfalaycfopvcopm.supabase.co",
		"SUPABASE_SERVICE_ROLE_KEY=" + strings.Repeat("k", 40),
		"APP_PUBLIC_URL=https://venue-os.app",
		"PUBLIC_API_BASE_URL=https://api.venue-os.app",
		"TRUSTED_PROXY_HOPS=1",
		"RESEND_API_KEY=re_" + strings.Repeat("r", 30),
		"EMAIL_FROM=VenueOS <alerts@venue-os.app>",
		"GIT_COMMIT_SHA=abc1234",
	}
}

func cat(t *testing.T) *Catalogue {
	t.Helper()
	c, err := loadCatalogue()
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// --- the catalogue -----------------------------------------------------------

func TestCatalogueIsConsistent(t *testing.T) {
	c := cat(t)
	for _, name := range c.BootRequired {
		if name != "NODE_ENV" && c.lookup(name) == nil {
			t.Errorf("boot-required %s has no move entry explaining it", name)
		}
	}
	for _, v := range c.Vars {
		switch v.Move {
		case "carry", "host", "review", "fixed", "platform", "deploy":
		default:
			t.Errorf("%s: unknown move class %q", v.Name, v.Move)
		}
		if v.Why == "" || v.IfChanged == "" {
			t.Errorf("%s: every entry says why it matters and what happens if it changes", v.Name)
		}
	}
	// The four secrets production refuses to boot without are carried, never generated, in a move.
	for _, name := range []string{"JWT_SECRET", "SESSION_SECRET", "DEVICE_SECRET_KEY", "DEVICE_JWT_SECRET"} {
		if v := c.lookup(name); v == nil || v.Move != "carry" || !v.Critical {
			t.Errorf("%s must be a critical carry-over", name)
		}
	}
}

// --- env parsing -------------------------------------------------------------

func TestParseEnvFile(t *testing.T) {
	ef := writeEnv(t,
		"# comment", "", "export A=1", `B="two words"`, "C='single'", "D=plain # trailing", "E=", "not a line", "A=2", "9BAD=x")
	if ef.Values["A"] != "2" || ef.Values["B"] != "two words" || ef.Values["C"] != "single" || ef.Values["D"] != "plain" {
		t.Fatalf("parsed wrong: %#v", ef.Values)
	}
	if len(ef.Duplicates) != 1 || ef.Duplicates[0] != "A" {
		t.Fatalf("duplicates: %v", ef.Duplicates)
	}
	if len(ef.BadLines) != 2 {
		t.Fatalf("bad lines: %v", ef.BadLines)
	}
	if _, ok := ef.get("E"); ok {
		t.Fatal("an empty value is not 'set'")
	}
}

// --- env check ---------------------------------------------------------------

func TestCheckEnvGoodFileHasNoFailures(t *testing.T) {
	r := quiet("env check")
	checkEnv(r, cat(t), nil, writeEnv(t, goodEnv()...), envCheckOptions{APIURL: "https://api.venue-os.app", WebURL: "https://venue-os.app"})
	if r.count(Fail) != 0 {
		t.Fatalf("a correct file must not fail: %s", ids(r))
	}
	mustStatus(t, r, "env.required", Pass)
	mustStatus(t, r, "env.device_key", Pass)
	mustStatus(t, r, "env.db_url", Pass)
	mustStatus(t, r, "env.storage", Pass)
	mustStatus(t, r, "env.api_base", Pass)
}

func TestCheckEnvCatchesWhatBreaksAMove(t *testing.T) {
	c := cat(t)
	replace := func(prefix, line string) []string {
		var out []string
		for _, l := range goodEnv() {
			if strings.HasPrefix(l, prefix) {
				if line != "" {
					out = append(out, line)
				}
			} else {
				out = append(out, l)
			}
		}
		return out
	}
	cases := []struct {
		name  string
		lines []string
		id    string
		want  Status
	}{
		{"missing device token secret", replace("DEVICE_JWT_SECRET=", ""), "env.required", Fail},
		{"missing DIRECT_URL (the boot-time migration needs it)", replace("DIRECT_URL=", ""), "env.required", Fail},
		{"marker left in", replace("JWT_SECRET=", "JWT_SECRET=<<COPY UNCHANGED from the current platform>>"), "env.placeholders", Fail},
		{"NODE_ENV not production", replace("NODE_ENV=", "NODE_ENV=staging"), "env.node_env", Fail},
		{"truncated encryption key", replace("DEVICE_SECRET_KEY=", "DEVICE_SECRET_KEY="+hex64[:32]), "env.device_key", Fail},
		{"encryption key not hex", replace("DEVICE_SECRET_KEY=", "DEVICE_SECRET_KEY="+strings.Repeat("z", 64)), "env.device_key", Fail},
		{"pgbouncer restored", replace("DATABASE_URL=", "DATABASE_URL=postgresql://u:p@h.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=10&pool_timeout=20"), "env.db_url", Fail},
		{"transaction port", replace("DATABASE_URL=", "DATABASE_URL=postgresql://u:p@h.pooler.supabase.com:6543/postgres"), "env.db_url", Fail},
		{"no pool size", replace("DATABASE_URL=", "DATABASE_URL=postgresql://u:p@h.pooler.supabase.com:5432/postgres"), "env.db_pool", Warn},
		{"sslmode Prisma ignores", replace("DATABASE_URL=", "DATABASE_URL=postgresql://u:p@h.pooler.supabase.com:5432/postgres?connection_limit=10&sslmode=verify-full"), "env.db_tls", Warn},
		{"old CA pinned for a new database host", replace("DATABASE_URL=", "DATABASE_URL=postgresql://u:p@db.newhost.example.org:5432/postgres?connection_limit=10&sslaccept=strict&sslcert=/etc/ssl/venueos/supabase-prod-ca-2021.crt"), "env.db_tls", Fail},
		{"CA file named but nothing writes it", replace("DATABASE_URL=", "DATABASE_URL=postgresql://u:p@db.newhost.example.org:5432/postgres?connection_limit=10&sslaccept=strict&sslcert=/tmp/venueos/database-ca.pem"), "env.db_ca", Fail},
		{"CA given but not used by the address", append(goodEnv(), "DATABASE_CA_PEM=LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0t"), "env.db_ca", Warn},
		{"migrations aimed at another database", replace("DIRECT_URL=", "DIRECT_URL=postgresql://u:p@aws-1-us-east-1.pooler.supabase.com:5432/other"), "env.direct_url", Fail},
		{"origin with a trailing slash", replace("ALLOWED_ORIGINS=", "ALLOWED_ORIGINS=https://venue-os.app/"), "env.origins", Fail},
		{"wildcard origin", replace("ALLOWED_ORIGINS=", "ALLOWED_ORIGINS=https://*.venue-os.app"), "env.origins", Fail},
		{"plain-http origin", replace("ALLOWED_ORIGINS=", "ALLOWED_ORIGINS=http://venue-os.app"), "env.origins_tls", Fail},
		{"web address not allowed", replace("ALLOWED_ORIGINS=", "ALLOWED_ORIGINS=https://other.example.org"), "env.origins_web", Fail},
		{"links to localhost", replace("APP_PUBLIC_URL=", "APP_PUBLIC_URL=http://localhost:3000"), "env.app_public_url", Fail},
		{"links default to localhost", replace("APP_PUBLIC_URL=", ""), "env.app_public_url", Warn},
		{"API base still the old host", replace("PUBLIC_API_BASE_URL=", "PUBLIC_API_BASE_URL=https://api-production-39a1.up.railway.app"), "env.api_base", Fail},
		{"proxy chain not stated", replace("TRUSTED_PROXY_HOPS=", ""), "env.proxy_hops", Warn},
		{"proxy chain nonsense", replace("TRUSTED_PROXY_HOPS=", "TRUSTED_PROXY_HOPS=0"), "env.proxy_hops", Fail},
		{"no Redis", replace("REDIS_URL=", ""), "env.redis", Warn},
		{"storage half set", replace("SUPABASE_SERVICE_ROLE_KEY=", ""), "env.storage", Fail},
		{"storage moved without a plan", replace("SUPABASE_URL=", "SUPABASE_URL=https://storage.newhost.example.org"), "env.storage", Warn},
		{"private address of the old platform", append(goodEnv(), "RENDERER_URL=http://renderer.railway.internal:8080"), "env.stale_hosts", Warn},
		{"commit not injected", replace("GIT_COMMIT_SHA=", ""), "env.commit", Warn},
		{"one value for two secrets", replace("SESSION_SECRET=", "SESSION_SECRET="+strings.Repeat("a", 64)), "env.reuse", Warn},
		{"passkey settings half set", append(goodEnv(), "WEBAUTHN_RP_ID=venue-os.app"), "env.webauthn", Fail},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := quiet("env check")
			checkEnv(r, c, nil, writeEnv(t, tc.lines...), envCheckOptions{APIURL: "https://api.venue-os.app", WebURL: "https://venue-os.app"})
			mustStatus(t, r, tc.id, tc.want)
		})
	}
}

func TestCheckEnvUnknownNamesNeedASchema(t *testing.T) {
	c := cat(t)
	schema := &EnvSchema{Vars: []SchemaVar{{Name: "PLAYER_NATIVE_VIDEO"}, {Name: "OLD_THING", Retired: true}}, byName: map[string]*SchemaVar{}}
	for i := range schema.Vars {
		schema.byName[schema.Vars[i].Name] = &schema.Vars[i]
	}
	env := writeEnv(t, append(goodEnv(), "PLAYER_NATIVE_VIDEO=all", "PLAYER_NATVE_VIDEO=all", "FF_ANYTHING=1", "OLD_THING=1")...)
	r := quiet("env check")
	checkEnv(r, c, schema, env, envCheckOptions{})
	mustStatus(t, r, "env.unknown", Warn)
	if d := detail(r, "env.unknown"); !strings.Contains(d, "PLAYER_NATVE_VIDEO") || strings.Contains(d, "FF_ANYTHING") || strings.Contains(d, "PLAYER_NATIVE_VIDEO,") {
		t.Fatalf("only the misspelt name is unknown: %s", d)
	}
	mustStatus(t, r, "env.retired", Warn)

	r2 := quiet("env check")
	checkEnv(r2, c, nil, env, envCheckOptions{})
	mustStatus(t, r2, "env.unknown", Skip) // no schema: say so, never accuse
}

// No report line may ever contain a secret's value.
func TestNoSecretValueIsEverReported(t *testing.T) {
	c := cat(t)
	secrets := map[string]string{
		"JWT_SECRET": "SECRETVALUE-jwt-" + strings.Repeat("q", 40), "SESSION_SECRET": "SECRETVALUE-sess-" + strings.Repeat("w", 40),
		"DEVICE_SECRET_KEY": hex64, "DEVICE_JWT_SECRET": "SECRETVALUE-dev-" + strings.Repeat("e", 40),
		"STRIPE_SECRET_KEY": "SECRETVALUE-billing", "SUPABASE_SERVICE_ROLE_KEY": "SECRETVALUE-supabase",
	}
	var oldLines, newLines []string
	for _, l := range goodEnv() {
		name := strings.SplitN(l, "=", 2)[0]
		if v, ok := secrets[name]; ok {
			oldLines = append(oldLines, name+"="+v)
			newLines = append(newLines, name+"="+v+"-changed")
		} else {
			oldLines = append(oldLines, l)
			newLines = append(newLines, l)
		}
	}
	oldLines = append(oldLines, "STRIPE_SECRET_KEY="+secrets["STRIPE_SECRET_KEY"], "DATABASE_PASSWORD_LIKE=hunter2hunter2")
	oldEnv, newEnv := writeEnv(t, oldLines...), writeEnv(t, newLines...)

	r := quiet("all")
	checkEnv(r, c, nil, oldEnv, envCheckOptions{APIURL: "https://api.venue-os.app", WebURL: "https://venue-os.app"})
	checkEnv(r, c, nil, newEnv, envCheckOptions{})
	compareEnv(r, c, oldEnv, newEnv)
	out, _ := json.Marshal(r)
	md := filepath.Join(t.TempDir(), "r.md")
	if err := r.writeFile(md); err != nil {
		t.Fatal(err)
	}
	mdRaw, _ := os.ReadFile(md)
	for _, blob := range []string{string(out), string(mdRaw)} {
		for _, needle := range []string{"SECRETVALUE", hex64, "hunter2", ":p@", "re_rrr", "kkkkkkkk"} {
			if strings.Contains(blob, needle) {
				t.Fatalf("a secret value (%q) reached a report", needle)
			}
		}
	}
}

// --- env compare -------------------------------------------------------------

func TestCompareEnv(t *testing.T) {
	c := cat(t)
	oldEnv := writeEnv(t, append(goodEnv(), "PLAYER_NATIVE_VIDEO=all", "PLAYER_LOOP_TWODECK=screen-1", "SSO_ENCRYPTION_KEY="+hex64, "PORT=8080")...)

	t.Run("identical carry-over passes", func(t *testing.T) {
		r := quiet("cmp")
		compareEnv(r, c, oldEnv, oldEnv)
		if r.count(Fail)+r.count(Warn) != 0 {
			t.Fatalf("identical files: %s", ids(r))
		}
		mustStatus(t, r, "cmp.carried", Pass)
	})
	t.Run("a regenerated device secret fails", func(t *testing.T) {
		var lines []string
		for _, l := range goodEnv() {
			if strings.HasPrefix(l, "DEVICE_JWT_SECRET=") {
				l = "DEVICE_JWT_SECRET=" + strings.Repeat("9", 64)
			}
			lines = append(lines, l)
		}
		r := quiet("cmp")
		compareEnv(r, c, oldEnv, writeEnv(t, lines...))
		mustStatus(t, r, "cmp.DEVICE_JWT_SECRET", Fail)
		mustStatus(t, r, "cmp.SSO_ENCRYPTION_KEY", Fail) // set on the old platform, absent from the new file
		mustStatus(t, r, "cmp.dropped", Warn)            // the two PLAYER_* switches
		if d := detail(r, "cmp.dropped"); !strings.Contains(d, "PLAYER_NATIVE_VIDEO") || strings.Contains(d, "PORT") {
			t.Fatalf("dropped switches named, platform variables ignored: %s", d)
		}
	})
	t.Run("a mid-rotation previous key is a carry-over", func(t *testing.T) {
		o := writeEnv(t, append(goodEnv(), "DEVICE_SECRET_KEY_PREVIOUS="+strings.Repeat("1", 64))...)
		r := quiet("cmp")
		compareEnv(r, c, o, writeEnv(t, goodEnv()...))
		mustStatus(t, r, "cmp.DEVICE_SECRET_KEY_PREVIOUS", Fail)
	})
}

// --- env template ------------------------------------------------------------

func TestEnvTemplates(t *testing.T) {
	c := cat(t)
	dir := t.TempDir()

	migrate := filepath.Join(dir, "m.env")
	if err := writeEnvTemplate(c, migrate, "migrate", "https://api.venue-os.app/api/v1", "https://venue-os.app", false); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(migrate)
	for _, name := range []string{"JWT_SECRET", "SESSION_SECRET", "DEVICE_SECRET_KEY", "DEVICE_JWT_SECRET"} {
		if !strings.Contains(string(raw), "\n"+name+"=<<COPY UNCHANGED") {
			t.Errorf("migrate mode must never generate %s", name)
		}
	}
	if !strings.Contains(string(raw), "PUBLIC_API_BASE_URL=https://api.venue-os.app\n") || !strings.Contains(string(raw), "ALLOWED_ORIGINS=https://venue-os.app\n") {
		t.Error("addresses are reduced to origins")
	}
	m, _ := parseEnvFile(migrate)
	r := quiet("check")
	checkEnv(r, c, nil, m, envCheckOptions{})
	mustStatus(t, r, "env.placeholders", Fail) // an unfilled template must not pass
	if err := writeEnvTemplate(c, migrate, "migrate", "", "", false); err == nil {
		t.Error("an existing file is never overwritten without --force")
	}
	if st, _ := os.Stat(migrate); st.Mode().Perm()&0o077 != 0 && os.PathSeparator == '/' {
		t.Errorf("the file must be private to its owner, got %v", st.Mode().Perm())
	}

	fresh := filepath.Join(dir, "f.env")
	if err := writeEnvTemplate(c, fresh, "fresh", "", "", false); err != nil {
		t.Fatal(err)
	}
	f, _ := parseEnvFile(fresh)
	seen := map[string]bool{}
	for _, name := range []string{"JWT_SECRET", "SESSION_SECRET", "DEVICE_SECRET_KEY", "DEVICE_JWT_SECRET"} {
		v := f.Values[name]
		if len(v) != 64 || !hexRE.MatchString(v) || seen[v] {
			t.Errorf("fresh mode generates a distinct 64-hex %s, got length %d", name, len(v))
		}
		seen[v] = true
	}
	if writeEnvTemplate(c, filepath.Join(dir, "x.env"), "production", "", "", false) == nil {
		t.Error("unknown mode must be refused")
	}
}

// --- verify, against a stand-in API -----------------------------------------

type fakeAPI struct {
	commit       string
	emergencyRed bool
	allowOrigins []string
	devCORS      bool
	noWebSocket  bool
	readyDown    bool
	uptime       float64
}

func (f *fakeAPI) handler() http.Handler {
	mux := http.NewServeMux()
	health := func(checks map[string]string, code int, statusText string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			origin := r.Header.Get("Origin")
			if origin != "" {
				ok := f.devCORS && strings.HasSuffix(origin, ".vercel.app")
				for _, o := range f.allowOrigins {
					ok = ok || o == origin
				}
				if ok {
					w.Header().Set("Access-Control-Allow-Origin", origin)
				}
				w.Header().Set("Access-Control-Allow-Credentials", "true")
			}
			if r.Method == http.MethodOptions {
				w.WriteHeader(204)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(code)
			json.NewEncoder(w).Encode(map[string]interface{}{"status": statusText, "checks": checks, "commit": f.commit, "uptime_s": f.uptime})
		}
	}
	mux.HandleFunc("/api/v1/health", health(map[string]string{"db": "ok", "redis": "ok"}, 200, "ok"))
	mux.HandleFunc("/api/v1/health/started", health(map[string]string{"boot": "ok"}, 200, "ok"))
	if f.readyDown {
		mux.HandleFunc("/api/v1/health/ready", health(map[string]string{"db": "down"}, 503, "degraded"))
	} else {
		mux.HandleFunc("/api/v1/health/ready", health(map[string]string{"db": "ok"}, 200, "ok"))
	}
	if f.emergencyRed {
		mux.HandleFunc("/api/v1/health/emergency-path", health(map[string]string{"db": "ok", "redis": "down", "push": "degraded", "ws_signer": "ok"}, 200, "degraded"))
	} else {
		mux.HandleFunc("/api/v1/health/emergency-path", health(map[string]string{"db": "ok", "redis": "ok", "push": "ok", "ws_signer": "ok"}, 200, "ok"))
	}
	mux.HandleFunc("/api/v1/realtime/time", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"serverNow":%d}`, time.Now().UnixMilli())
	})
	mux.HandleFunc("/realtime", func(w http.ResponseWriter, r *http.Request) {
		if f.noWebSocket || !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
			http.Error(w, "Bad Gateway", 502) // what a proxy that drops the Upgrade header answers
			return
		}
		sum := sha1.Sum([]byte(r.Header.Get("Sec-WebSocket-Key") + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
		hj, _ := w.(http.Hijacker)
		conn, buf, _ := hj.Hijack()
		defer conn.Close()
		buf.WriteString("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
			base64.StdEncoding.EncodeToString(sum[:]) + "\r\n\r\n")
		buf.Flush()
		io.Copy(io.Discard, conn)
	})
	return mux
}

func verifyAgainst(t *testing.T, f *fakeAPI, opt verifyOptions) *Report {
	t.Helper()
	srv := httptest.NewServer(f.handler())
	t.Cleanup(srv.Close)
	t.Setenv("NO_PROXY", "127.0.0.1,localhost")
	t.Setenv("no_proxy", "127.0.0.1,localhost")
	opt.API = srv.URL
	opt.Timeout = 5 * time.Second
	r := quiet("verify")
	runVerify(r, opt)
	return r
}

func TestVerifyHealthyDeployment(t *testing.T) {
	const web = "https://venue-os.app"
	r := verifyAgainst(t, &fakeAPI{commit: "1515eed9b239", allowOrigins: []string{web}}, verifyOptions{CORSOrigin: web, ExpectCommit: "1515eed"})
	if r.count(Fail) != 0 {
		t.Fatalf("healthy deployment: %s", ids(r))
	}
	for _, id := range []string{"api.health", "api.commit", "api.started", "api.ready", "api.emergency", "api.time", "api.realtime", "api.cors", "api.cors_closed"} {
		mustStatus(t, r, id, Pass)
	}
}

func TestVerifyCatchesABrokenMove(t *testing.T) {
	const web = "https://venue-os.app"
	t.Run("proxy drops the WebSocket upgrade", func(t *testing.T) {
		r := verifyAgainst(t, &fakeAPI{commit: "abc", allowOrigins: []string{web}, noWebSocket: true}, verifyOptions{CORSOrigin: web})
		mustStatus(t, r, "api.realtime", Fail)
	})
	t.Run("alert path degraded is a failure, not a warning", func(t *testing.T) {
		r := verifyAgainst(t, &fakeAPI{commit: "abc", allowOrigins: []string{web}, emergencyRed: true}, verifyOptions{CORSOrigin: web})
		mustStatus(t, r, "api.emergency", Fail)
	})
	t.Run("database unreachable from the new host", func(t *testing.T) {
		r := verifyAgainst(t, &fakeAPI{commit: "abc", allowOrigins: []string{web}, readyDown: true}, verifyOptions{CORSOrigin: web})
		mustStatus(t, r, "api.ready", Fail)
	})
	t.Run("web origin not allowed", func(t *testing.T) {
		r := verifyAgainst(t, &fakeAPI{commit: "abc", allowOrigins: []string{"https://old.example.org"}}, verifyOptions{CORSOrigin: web})
		mustStatus(t, r, "api.cors", Fail)
	})
	t.Run("development CORS fallback active", func(t *testing.T) {
		r := verifyAgainst(t, &fakeAPI{commit: "abc", allowOrigins: []string{web}, devCORS: true}, verifyOptions{CORSOrigin: web})
		mustStatus(t, r, "api.cors_closed", Fail)
	})
	t.Run("commit not injected", func(t *testing.T) {
		r := verifyAgainst(t, &fakeAPI{commit: "dev", allowOrigins: []string{web}}, verifyOptions{CORSOrigin: web})
		mustStatus(t, r, "api.commit", Fail)
	})
	t.Run("wrong build deployed", func(t *testing.T) {
		r := verifyAgainst(t, &fakeAPI{commit: "aaaaaaa1", allowOrigins: []string{web}}, verifyOptions{CORSOrigin: web, ExpectCommit: "bbbbbbb2"})
		mustStatus(t, r, "api.commit", Fail)
	})
	t.Run("nothing listening", func(t *testing.T) {
		t.Setenv("NO_PROXY", "127.0.0.1,localhost")
		r := quiet("verify")
		runVerify(r, verifyOptions{API: "http://127.0.0.1:1", Timeout: 2 * time.Second})
		mustStatus(t, r, "api.reach", Fail)
		if len(r.Results) != 1 {
			t.Fatalf("stop at the first unreachable answer: %s", ids(r))
		}
	})
}

func TestVerifyBaselineAndWeb(t *testing.T) {
	t.Setenv("NO_PROXY", "127.0.0.1,localhost")
	t.Setenv("no_proxy", "127.0.0.1,localhost")
	newAPI := &fakeAPI{commit: "new1234", uptime: 50}
	apiSrv := httptest.NewServer(newAPI.handler())
	defer apiSrv.Close()
	oldSrv := httptest.NewServer((&fakeAPI{commit: "old9999", uptime: 90000}).handler())
	defer oldSrv.Close()

	// A stand-in web app whose build was compiled against bakedAPI and whose
	// gateway forwards to gatewayTarget.
	webFor := func(bakedAPI string, gateway *fakeAPI) *httptest.Server {
		mux := http.NewServeMux()
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "<html></html>") })
		mux.HandleFunc("/player", func(w http.ResponseWriter, r *http.Request) {
			ws := strings.Replace(bakedAPI, "http://", "ws://", 1)
			w.Header().Set("Content-Security-Policy-Report-Only", "default-src 'self'; connect-src 'self' "+bakedAPI+" "+ws+" https: wss:; frame-src 'self'")
			fmt.Fprint(w, "<html></html>")
		})
		mux.HandleFunc("/sw-player.js", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
			fmt.Fprint(w, "// sw")
		})
		mux.Handle("/api/v1/health", gateway.handler())
		s := httptest.NewServer(mux)
		t.Cleanup(s.Close)
		return s
	}

	t.Run("web rebuilt for the new API", func(t *testing.T) {
		web := webFor(apiSrv.URL, newAPI)
		r := quiet("verify")
		runVerify(r, verifyOptions{API: apiSrv.URL, Web: web.URL, Baseline: oldSrv.URL, Timeout: 5 * time.Second})
		mustStatus(t, r, "web.baked_api", Pass)
		mustStatus(t, r, "web.gateway", Pass)
		mustStatus(t, r, "web.sw", Pass)
		mustStatus(t, r, "baseline", Warn) // different commits on old and new
	})
	t.Run("web still compiled against the old API", func(t *testing.T) {
		web := webFor(oldSrv.URL, &fakeAPI{commit: "old9999", uptime: 90000})
		r := quiet("verify")
		runVerify(r, verifyOptions{API: apiSrv.URL, Web: web.URL, Timeout: 5 * time.Second})
		mustStatus(t, r, "web.baked_api", Fail)
		mustStatus(t, r, "web.gateway", Fail)
	})
	t.Run("same build, but the gateway reaches the old process", func(t *testing.T) {
		web := webFor(apiSrv.URL, &fakeAPI{commit: "new1234", uptime: 90000})
		r := quiet("verify")
		runVerify(r, verifyOptions{API: apiSrv.URL, Web: web.URL, Timeout: 5 * time.Second})
		mustStatus(t, r, "web.gateway", Warn)
	})
}

func TestNormalizeRoot(t *testing.T) {
	for in, want := range map[string]string{
		"api.venue-os.app":                       "https://api.venue-os.app",
		"https://api.venue-os.app/api/v1/health": "https://api.venue-os.app",
		"http://127.0.0.1:18080/":                "http://127.0.0.1:18080",
		" https://API.example.org ":              "https://API.example.org",
	} {
		if got, err := normalizeRoot(in); err != nil || got != want {
			t.Errorf("%q -> %q (%v), want %q", in, got, err, want)
		}
	}
	for _, bad := range []string{"", "ftp://x", "://"} {
		if _, err := normalizeRoot(bad); err == nil {
			t.Errorf("%q should be refused", bad)
		}
	}
}

// --- reports -----------------------------------------------------------------

func TestExitCodeFollowsFailuresOnly(t *testing.T) {
	r := quiet("x")
	r.warn("a", "w", "", "")
	r.info("b", "i", "")
	if r.exitCode() != 0 {
		t.Fatal("warnings do not fail a run")
	}
	r.fail("c", "f", "", "")
	if r.exitCode() != 1 {
		t.Fatal("one failure fails the run")
	}
}

func TestRedactSecrets(t *testing.T) {
	env := map[string]string{"JWT_SECRET": strings.Repeat("s", 64), "PORT": "8080"}
	out := redactSecrets("booting with "+strings.Repeat("s", 64)+" on 8080", env)
	if strings.Contains(out, "ssss") || !strings.Contains(out, "<JWT_SECRET>") || !strings.Contains(out, "8080") {
		t.Fatalf("got %q", out)
	}
}

// --- markdown ----------------------------------------------------------------

func TestRenderMarkdown(t *testing.T) {
	src := strings.Join([]string{
		"# Title", "", "A paragraph with `code <b>` and **bold** and a [link](https://example.org) and [repo link](docs/X.md).", "",
		"## Section one", "", "| Name | What |", "|---|---|", "| `A|B` | x \\| y |", "| c | <script> |", "",
		"- [ ] first", "- second", "  continued", "  - nested", "", "1. one", "2. two", "",
		"> **Warning.** quoted", "", "```", "raw <html> & `ticks`", "```", "", "<!-- GENERATED -->", "## Section one", "",
		"a `1` b `2` c `3` d `4` e `5` f `6` g `7` h `8` i `9` j `10` k `11` l `12`",
	}, "\n")
	out, toc := renderMarkdown(src, "")
	for _, want := range []string{
		`<h1 id="title">Title</h1>`, `<code>code &lt;b&gt;</code>`, `<strong>bold</strong>`, `<a href="https://example.org">link</a>`,
		`<th>Name</th>`, `<td><code>A|B</code></td>`, `<td>x | y</td>`, `&lt;script&gt;`,
		`<span class="box"></span>first`, `second continued`, `<ol>`, `<blockquote>`,
		"raw &lt;html&gt; &amp; `ticks`", `id="section-one-2"`, `<code>12</code>`, `<code>10</code>`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
	for _, never := range []string{"<script>", "GENERATED", `href="docs/X.md"`, "\x00"} {
		if strings.Contains(out, never) {
			t.Errorf("must not contain %q", never)
		}
	}
	if strings.Count(out, "<ul>") != strings.Count(out, "</ul>") || strings.Count(out, "<ol>") != strings.Count(out, "</ol>") || strings.Count(out, "<li>") != strings.Count(out, "</li>") {
		t.Errorf("unbalanced lists:\n%s", out)
	}
	if len(toc) != 3 || toc[1].Level != 2 || toc[1].ID != "section-one" {
		t.Errorf("toc: %+v", toc)
	}
}

func TestParseArgs(t *testing.T) {
	flags, pos, err := parseArgs([]string{"file.env", "--api-url", "https://a", "--web-url=https://w", "--force"}, "force")
	if err != nil || len(pos) != 1 || pos[0] != "file.env" || flags["api-url"] != "https://a" || flags["web-url"] != "https://w" || flags["force"] != "true" {
		t.Fatalf("%v %v %v", flags, pos, err)
	}
	if _, _, err := parseArgs([]string{"--out"}); err == nil {
		t.Fatal("a value flag without a value is an error")
	}
	if allowed(flags, "api-url") == nil {
		t.Fatal("unknown options are refused")
	}
}

func TestToLibpq(t *testing.T) {
	pw := "p" + strings.Repeat("w", 9)
	// The application's string for a managed server: pooler parameters are Prisma's, not libpq's.
	e, err := toLibpq("source", "postgresql://app:"+pw+"@db.example.org:5432/main?connection_limit=10&pool_timeout=20&pgbouncer=true&schema=public", "")
	if err != nil {
		t.Fatal(err)
	}
	for _, gone := range []string{"connection_limit", "pool_timeout", "pgbouncer", "schema="} {
		if strings.Contains(e.libpq, gone) {
			t.Errorf("%s must not reach the PostgreSQL tools: %s", gone, e.libpq)
		}
	}
	if !strings.Contains(e.libpq, "sslmode=require") || !e.unsafe {
		t.Errorf("a remote server without a CA is encrypted and flagged unverified: %s unsafe=%v", e.libpq, e.unsafe)
	}
	if e.display != "app@db.example.org:5432/main" || strings.Contains(e.display, pw) {
		t.Errorf("display must name the server and never the password: %s", e.display)
	}
	// With a CA file the server is verified.
	e, _ = toLibpq("target", "postgres://app:"+pw+"@db.example.org/main?sslmode=require", "ca.pem")
	if !strings.Contains(e.libpq, "sslmode=verify-full") || !strings.Contains(e.libpq, "sslrootcert=%2Fca%2Ftarget.crt") || e.unsafe || e.port != "5432" {
		t.Errorf("CA: %s unsafe=%v port=%s", e.libpq, e.unsafe, e.port)
	}
	// An explicit sslmode is the operator's choice; a container name or this machine is left alone.
	e, _ = toLibpq("target", "postgresql://app:"+pw+"@db.example.org/main?sslmode=verify-ca", "")
	if !strings.Contains(e.libpq, "sslmode=verify-ca") || e.unsafe {
		t.Errorf("explicit sslmode kept: %s", e.libpq)
	}
	for _, local := range []string{"postgresql://u:" + pw + "@localhost:5433/x", "postgresql://u:" + pw + "@pg-b/x"} {
		e, err = toLibpq("target", local, "")
		if err != nil || strings.Contains(e.libpq, "sslmode") || e.unsafe {
			t.Errorf("local server: %v %+v", err, e)
		}
	}
	for _, bad := range []string{"", "mysql://u@h/x", "postgresql://u@h", "postgresql:///x", "not a url"} {
		if _, err := toLibpq("source", bad, ""); err == nil {
			t.Errorf("%q must be refused", bad)
		}
	}
}

func TestDBRedact(t *testing.T) {
	pw := "s3" + strings.Repeat("x", 10) + "/+"
	raw := "postgresql://app:" + url.QueryEscape(pw) + "@db.example.org:5432/main"
	src, err := toLibpq("source", raw, "")
	if err != nil {
		t.Fatal(err)
	}
	tgt, _ := toLibpq("target", "postgresql://new:"+strings.Repeat("y", 12)+"@pg.example.net/main", "")
	m := &dbMove{src: src, tgt: tgt}
	out := m.redact("pg_dump: error: connection to " + src.libpq + " failed; password " + pw + " / " + url.QueryEscape(pw) + " rejected; then " + tgt.raw)
	for _, never := range []string{pw, url.QueryEscape(pw), strings.Repeat("y", 12), "db.example.org:5432/main?"} {
		if strings.Contains(out, never) {
			t.Errorf("redact left %q in: %s", never, out)
		}
	}
	if !strings.Contains(out, "<source connection>") || !strings.Contains(out, "<target connection>") {
		t.Errorf("redact: %s", out)
	}
}

func TestDBOpenEndsRefusals(t *testing.T) {
	dir := t.TempDir()
	write := func(name, body string) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		return p
	}
	pw := strings.Repeat("z", 12)
	old := write("old.env", "DATABASE_URL=postgresql://a:"+pw+"@pool.example.org:5432/main?pgbouncer=true\nDIRECT_URL=postgresql://a:"+pw+"@db.example.org:5432/main\n")
	same := write("same.env", "DIRECT_URL=postgresql://b:"+pw+"@db.example.org:5432/main\n")
	neu := write("new.env", "DATABASE_URL=postgresql://app:"+pw+"@pg.example.net:5432/venueos\n")
	empty := write("empty.env", "REDIS_URL=redis://localhost\n")

	// Source and target naming the same database is refused before anything connects.
	rep := newReport("db copy", "t")
	if _, _, _, ok := openEnds(rep, dbOptions{FromFile: old, ToFile: same}); ok {
		t.Fatal("the same database as source and target must be refused")
	}
	if !strings.Contains(fmt.Sprint(rep.Results), "different databases") {
		t.Errorf("report should say why: %+v", rep.Results)
	}
	// A file without a connection string is refused, and so is a missing file.
	if _, _, _, ok := openEnds(newReport("db copy", "t"), dbOptions{FromFile: old, ToFile: empty}); ok {
		t.Fatal("a target file with no connection string must be refused")
	}
	if _, _, _, ok := openEnds(newReport("db copy", "t"), dbOptions{FromFile: filepath.Join(dir, "missing.env"), ToFile: neu}); ok {
		t.Fatal("a missing source file must be refused")
	}
	// DIRECT_URL wins for the copy; DATABASE_URL is what the application will use afterwards.
	src, tgt, app, ok := openEnds(newReport("db copy", "t"), dbOptions{FromFile: old, ToFile: neu})
	if !ok || src.host != "db.example.org" || tgt.host != "pg.example.net" || !strings.Contains(app, "pg.example.net") {
		t.Fatalf("ends: %v %+v %+v %s", ok, src, tgt, "app url host")
	}
}

func TestDBRehostRules(t *testing.T) {
	pw := strings.Repeat("q", 12)
	newDB, _ := toLibpq("target", "postgresql://venueos_app:"+pw+"@pg.example.net:5432/venueos", "")
	oldDirect, _ := toLibpq("target", "postgresql://postgres:"+pw+"@db.abcdefghijklmnop.example.co:5432/postgres", "")
	oldPooled, _ := toLibpq("target", "postgresql://postgres.abcdefghijklmnop:"+pw+"@pooler.example.com:5432/postgres", "")
	const oldHost, newHost = "abcdefghijklmnop.example.co", "storage.example.org"
	if why := rehostRefusal(oldHost, newHost, newDB); why != "" {
		t.Fatalf("a new database must be accepted: %s", why)
	}
	for name, tc := range map[string]struct {
		o, n string
		db   *dbEnd
	}{
		"old database, direct":    {oldHost, newHost, oldDirect},
		"old database, pooled":    {oldHost, newHost, oldPooled},
		"same host":               {oldHost, oldHost, newDB},
		"a URL instead of a host": {"https://" + oldHost, newHost, newDB},
		"a path":                  {oldHost, newHost + "/storage", newDB},
		"a quote":                 {oldHost, "x.org'; drop table screens; --", newDB},
		"a LIKE wildcard":         {"abc_efgh.example.co", newHost, newDB},
		"upper case":              {oldHost, "Storage.Example.org", newDB},
		"not a fully named host":  {"localhost", newHost, newDB},
		"empty":                   {"", newHost, newDB},
	} {
		if rehostRefusal(tc.o, tc.n, tc.db) == "" {
			t.Errorf("%s must be refused", name)
		}
	}

	cols, err := parseRehostScan("assets|file_url|text|text|12\nassets|name|text|text|0\ntemplates|brand_kit|jsonb|jsonb|3\naudit_logs|details|text|text|40\nboards|tags|ARRAY|_text|2\n")
	if err != nil || len(cols) != 4 {
		t.Fatalf("scan: %v %+v", err, cols)
	}
	if _, err := parseRehostScan("assets|file_url|text|text|many\n"); err == nil {
		t.Fatal("a count that is not a number is an error")
	}
	todo, rows := summariseRehost(cols, false)
	history, historyRows := summariseRehost(cols, true)
	if rows != 17 || strings.Contains(todo, "audit_logs") || historyRows != 40 || !strings.Contains(history, "audit_logs.details") {
		t.Errorf("the audit log is reported and never rewritten: %q %d / %q %d", todo, rows, history, historyRows)
	}
	want := map[string]string{
		"assets.file_url":     `update public."assets" set "file_url" = replace("file_url", 'abcdefghijklmnop.example.co', 'storage.example.org') where "file_url"::text like '%abcdefghijklmnop.example.co%';`,
		"templates.brand_kit": `update public."templates" set "brand_kit" = replace("brand_kit"::text, 'abcdefghijklmnop.example.co', 'storage.example.org')::jsonb where "brand_kit"::text like '%abcdefghijklmnop.example.co%';`,
		"boards.tags":         `update public."boards" set "tags" = replace("tags"::text, 'abcdefghijklmnop.example.co', 'storage.example.org')::text[] where "tags"::text like '%abcdefghijklmnop.example.co%';`,
	}
	for _, c := range cols {
		if w, ok := want[c.name()]; ok && c.updateSQL(oldHost, newHost) != w {
			t.Errorf("%s:\n got %s\nwant %s", c.name(), c.updateSQL(oldHost, newHost), w)
		}
	}
}
