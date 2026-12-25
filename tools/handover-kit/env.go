package main

import (
	"bufio"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/url"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// EnvFile is a parsed KEY=VALUE file. Values are held in memory only and are
// never printed: every message built from them names a length, a host or a
// comparison.
type EnvFile struct {
	Path       string
	Values     map[string]string
	Order      []string
	Duplicates []string
	BadLines   []int
}

var envNameRE = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

func parseEnvFile(path string) (*EnvFile, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	ef := &EnvFile{Path: path, Values: map[string]string{}}
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	n := 0
	for sc.Scan() {
		n++
		line := strings.TrimSpace(strings.TrimPrefix(sc.Text(), "\xef\xbb\xbf"))
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = strings.TrimSpace(strings.TrimPrefix(line, "export "))
		eq := strings.IndexByte(line, '=')
		if eq <= 0 {
			ef.BadLines = append(ef.BadLines, n)
			continue
		}
		key := strings.TrimSpace(line[:eq])
		if !envNameRE.MatchString(key) {
			ef.BadLines = append(ef.BadLines, n)
			continue
		}
		val := unquoteEnvValue(strings.TrimSpace(line[eq+1:]))
		if _, seen := ef.Values[key]; seen {
			ef.Duplicates = append(ef.Duplicates, key)
		} else {
			ef.Order = append(ef.Order, key)
		}
		ef.Values[key] = val
	}
	return ef, sc.Err()
}

func unquoteEnvValue(v string) string {
	if len(v) >= 2 {
		q := v[0]
		if (q == '"' || q == '\'') && v[len(v)-1] == q {
			inner := v[1 : len(v)-1]
			if q == '"' {
				inner = strings.NewReplacer(`\n`, "\n", `\"`, `"`, `\\`, `\`).Replace(inner)
			}
			return inner
		}
	}
	// Unquoted: a " #" starts a trailing comment.
	if i := strings.Index(v, " #"); i >= 0 {
		v = strings.TrimSpace(v[:i])
	}
	return v
}

func (e *EnvFile) get(name string) (string, bool) {
	v, ok := e.Values[name]
	return v, ok && strings.TrimSpace(v) != ""
}

var placeholderRE = regexp.MustCompile(`(?i)(<<|>>|changeme|change_me|replace[-_ ]?me|your[-_][a-z]|^x{4,}$|^todo$|example\.com)`)

func looksLikePlaceholder(v string) bool { return placeholderRE.MatchString(v) }

func fingerprint(v string) string {
	sum := sha256.Sum256([]byte(v))
	return hex.EncodeToString(sum[:])
}

func originOf(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "", fmt.Errorf("not a URL with a scheme and host")
	}
	return strings.ToLower(u.Scheme) + "://" + strings.ToLower(u.Host), nil
}

func isLocalHost(host string) bool {
	h := strings.ToLower(host)
	if i := strings.LastIndexByte(h, ':'); i > 0 && !strings.Contains(h, "]") {
		h = h[:i]
	}
	return h == "localhost" || h == "127.0.0.1" || h == "::1" || h == "[::1]" || strings.HasSuffix(h, ".localhost")
}

var hexRE = regexp.MustCompile(`^[0-9a-fA-F]+$`)

type envCheckOptions struct {
	APIURL string // the API's public address on the new host, if known
	WebURL string // the web app's public address, if known
}

// checkEnv judges an environment file for a production API on a new host.
func checkEnv(rep *Report, cat *Catalogue, schema *EnvSchema, env *EnvFile, opt envCheckOptions) {
	if len(env.BadLines) > 0 {
		rep.warn("env.syntax", "Lines that are not NAME=value",
			fmt.Sprintf("line(s) %s were ignored", joinInts(env.BadLines)), "Fix or remove them; a platform import would drop them silently.")
	}
	if len(env.Duplicates) > 0 {
		rep.warn("env.duplicates", "Variables set more than once",
			strings.Join(uniq(env.Duplicates), ", ")+" - the last value wins here; a platform may choose differently.", "Keep one line per variable.")
	}

	// 1. What production refuses to boot without.
	var missing []string
	for _, name := range cat.BootRequired {
		if _, ok := env.get(name); !ok {
			missing = append(missing, name)
		}
	}
	if len(missing) > 0 {
		rep.fail("env.required", "Variables production refuses to boot without",
			"missing: "+strings.Join(missing, ", "), "Set every one. The four secrets are copied from the current platform, never regenerated, when this host will serve existing data.")
	} else {
		rep.pass("env.required", "Variables production refuses to boot without", fmt.Sprintf("all %d present", len(cat.BootRequired)))
	}

	if v, ok := env.get("NODE_ENV"); ok && v != "production" {
		rep.fail("env.node_env", "NODE_ENV", fmt.Sprintf("is %q", v),
			"Must be exactly production: anything else switches on the development CORS fallback and switches off the boot refusals.")
	}

	// 2. Placeholders left behind.
	var placeholders []string
	for _, name := range env.Order {
		if looksLikePlaceholder(env.Values[name]) {
			placeholders = append(placeholders, name)
		}
	}
	if len(placeholders) > 0 {
		rep.fail("env.placeholders", "Placeholder values still in the file",
			strings.Join(placeholders, ", "), "Replace each with the real value. A <<COPY ...>> marker means: paste the value from the current platform.")
	} else {
		rep.pass("env.placeholders", "No placeholder values left", "")
	}

	// 3. The four boot secrets: length, and the encryption key's shape.
	for _, name := range []string{"JWT_SECRET", "SESSION_SECRET", "DEVICE_SECRET_KEY", "DEVICE_JWT_SECRET"} {
		v, ok := env.get(name)
		if !ok || looksLikePlaceholder(v) {
			continue
		}
		if len(v) < 16 {
			rep.fail("env.secret."+name, name+" length", fmt.Sprintf("%d characters", len(v)), "Production refuses to boot below 16 characters.")
		}
	}
	if v, ok := env.get("DEVICE_SECRET_KEY"); ok && !looksLikePlaceholder(v) {
		head := v
		if len(head) > 64 {
			head = head[:64]
		}
		switch {
		case len(v) < 64:
			rep.fail("env.device_key", "DEVICE_SECRET_KEY shape", fmt.Sprintf("%d characters", len(v)),
				"The stored-credential ciphers need 64 hexadecimal characters and throw in production on anything shorter. If this is the value from the current platform, it was copied incompletely.")
		case !hexRE.MatchString(head):
			rep.fail("env.device_key", "DEVICE_SECRET_KEY shape", "its first 64 characters are not all hexadecimal",
				"The first 64 characters are read as the AES-256 key in hexadecimal. Copy the value from the current platform exactly.")
		default:
			rep.pass("env.device_key", "DEVICE_SECRET_KEY shape", fmt.Sprintf("%d characters, hexadecimal key present", len(v)))
		}
	}
	// One secret reused for several purposes.
	seen := map[string][]string{}
	for _, name := range []string{"JWT_SECRET", "SESSION_SECRET", "DEVICE_SECRET_KEY", "DEVICE_JWT_SECRET", "GATEWAY_SHARED_SECRET", "SESSION_BFF_SECRET", "PROXY_RENDER_SECRET"} {
		if v, ok := env.get(name); ok && !looksLikePlaceholder(v) {
			seen[fingerprint(v)] = append(seen[fingerprint(v)], name)
		}
	}
	var reused []string
	for _, names := range seen {
		if len(names) > 1 {
			sort.Strings(names)
			reused = append(reused, strings.Join(names, " = "))
		}
	}
	sort.Strings(reused)
	if len(reused) > 0 {
		rep.warn("env.reuse", "One value used for several secrets", strings.Join(reused, "; "),
			"If the current platform really runs this way, carry it over unchanged and plan a rotation; never 'fix' it during the move.")
	}

	checkDatabaseURLs(rep, cat, env)
	checkOrigins(rep, env, opt)

	// 6. The proxy chain.
	if v, ok := env.get("TRUSTED_PROXY_HOPS"); !ok {
		rep.warn("env.proxy_hops", "TRUSTED_PROXY_HOPS is not set",
			"the API will assume 2 proxies, which was measured for the current platform",
			"Count the proxies between the internet and the container on the new platform and set it explicitly. Too high and a caller can choose the IP address that is rate-limited and written to the audit log; too low and every caller shares the proxy's address.")
	} else if n, err := strconv.Atoi(v); err != nil || n < 1 {
		rep.fail("env.proxy_hops", "TRUSTED_PROXY_HOPS", fmt.Sprintf("is %q", v), "Must be a whole number of 1 or more; anything else silently becomes 2.")
	} else {
		rep.info("env.proxy_hops", "TRUSTED_PROXY_HOPS", fmt.Sprintf("set to %d - confirm it against the new platform's real proxy chain; this cannot be checked from a file", n))
	}

	// 7. Redis.
	if _, ok := env.get("REDIS_URL"); !ok {
		rep.warn("env.redis", "REDIS_URL is not set",
			"real-time alert delivery falls back to polling, sign-out answers an error, sessions live in one process's memory, and scheduled jobs lose their single-leader lock",
			"Provide a Redis with a password, persistence and maxmemory-policy noeviction.")
	} else if v, _ := env.get("REDIS_DISABLED"); strings.EqualFold(v, "true") || v == "1" {
		rep.warn("env.redis", "REDIS_DISABLED is on", "Redis is configured and then switched off", "Remove REDIS_DISABLED for production.")
	} else {
		rep.pass("env.redis", "Redis is configured", "")
	}

	// 8. Storage: both or neither.
	_, hasSU := env.get("SUPABASE_URL")
	_, hasSK := env.get("SUPABASE_SERVICE_ROLE_KEY")
	switch {
	case hasSU && hasSK:
		if u, err := url.Parse(env.Values["SUPABASE_URL"]); err == nil && u.Host != "" {
			if strings.EqualFold(u.Host, cat.Current.StorageHost) {
				rep.pass("env.storage", "Storage is configured", "pointing at the current storage project - nothing stored needs rewriting")
			} else {
				rep.warn("env.storage", "Storage points at a different host", "SUPABASE_URL host is "+u.Host,
					"Every stored media address carries the old host, the players only trust the old host for native video, and no rewrite tool exists yet. Read 'Moving storage' in the handover document before using this value with existing data.")
			}
		}
	case hasSU != hasSK:
		rep.fail("env.storage", "Storage is half configured", "one of SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY is set without the other", "Set both.")
	default:
		rep.warn("env.storage", "Storage is not configured", "the API boots, and every upload, logo and signed link fails", "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.")
	}

	// 9. Mail and billing.
	if _, ok := env.get("RESEND_API_KEY"); !ok {
		rep.warn("env.mail", "RESEND_API_KEY is not set", "production throws when it tries to send mail: invitations, password resets, alert emails", "Carry the key over.")
	}
	if v, ok := env.get("EMAIL_FROM"); !ok || strings.Contains(v, "resend.dev") {
		rep.warn("env.mail_from", "EMAIL_FROM", "unset, or the provider's test address, which only delivers to the account owner", "Carry over the current sending address.")
	}
	_, hasStripe := env.get("STRIPE_SECRET_KEY")
	_, hasHook := env.get("STRIPE_WEBHOOK_SECRET")
	if hasStripe && !hasHook {
		rep.warn("env.stripe", "Stripe key without its webhook secret", "payments would be taken and the product would never hear about them", "Carry STRIPE_WEBHOOK_SECRET over as well.")
	}

	// 10. Passkeys.
	_, hasRP := env.get("WEBAUTHN_RP_ID")
	_, hasWO := env.get("WEBAUTHN_ORIGINS")
	if hasRP != hasWO {
		rep.fail("env.webauthn", "Passkey settings are half set", "WEBAUTHN_RP_ID and WEBAUTHN_ORIGINS must be set together or not at all", "Set both, or remove both to derive them from ALLOWED_ORIGINS.")
	}

	// 11. Addresses of the platform being left.
	if opt.APIURL != "" {
		if o, err := originOf(opt.APIURL); err == nil && !strings.Contains(o, "railway.app") {
			var stale []string
			for _, name := range env.Order {
				v := env.Values[name]
				if strings.Contains(v, "railway.internal") || strings.Contains(v, "up.railway.app") {
					stale = append(stale, name)
				}
			}
			if len(stale) > 0 {
				rep.warn("env.stale_hosts", "Values still naming the current platform", strings.Join(stale, ", "),
					"These addresses do not exist on the new host (the private renderer and Redis addresses in particular).")
			}
		}
	}

	// 11b. The commit the API reports. The platform being left injects it.
	if _, ok := env.get("GIT_COMMIT_SHA"); !ok {
		if _, onRailway := env.get("RAILWAY_GIT_COMMIT_SHA"); !onRailway {
			rep.warn("env.commit", "GIT_COMMIT_SHA is not in this file",
				"the current platform injects the commit by itself; elsewhere the API reports its commit as 'dev'",
				"Have the new platform's deploy step set GIT_COMMIT_SHA to the commit being deployed, on every deploy. (Correct to leave it out of a static file - but then confirm with: venueos-handover verify.)")
		}
	}

	// 12. Names the product does not read, and retired ones.
	var unknown, retired []string
	for _, name := range env.Order {
		if !known(cat, schema, name) {
			unknown = append(unknown, name)
		}
		if schema != nil {
			if sv, ok := schema.byName[name]; ok && sv.Retired {
				retired = append(retired, name)
			}
		}
	}
	if schema == nil {
		rep.skip("env.unknown", "Names checked against the environment schema", "this build carries no schema (development build)")
	} else if len(unknown) > 0 {
		rep.warn("env.unknown", "Names the API does not read", strings.Join(unknown, ", "),
			"A misspelt name is a setting that silently does nothing. Variables for the web app or another service do not belong in the API's file.")
	} else {
		rep.pass("env.unknown", "Every name is one the API reads", fmt.Sprintf("checked against %d declared variables", len(schema.Vars)))
	}
	if len(retired) > 0 {
		rep.warn("env.retired", "Retired variables", strings.Join(retired, ", "), "They no longer do anything; remove them.")
	}

	// 13. Things a file cannot prove.
	var shared []string
	for _, v := range cat.Vars {
		if v.SharedWithWeb {
			if _, ok := env.get(v.Name); ok {
				shared = append(shared, v.Name)
			}
		}
	}
	if len(shared) > 0 {
		rep.info("env.shared", "Values that must be identical on the web deployment", strings.Join(shared, ", "))
	}
}

func checkDatabaseURLs(rep *Report, cat *Catalogue, env *EnvFile) {
	raw, ok := env.get("DATABASE_URL")
	if !ok || looksLikePlaceholder(raw) {
		return
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || (u.Scheme != "postgresql" && u.Scheme != "postgres") {
		rep.fail("env.db_url", "DATABASE_URL", "is not a postgresql:// address", "Use postgresql://user:password@host:5432/database?connection_limit=10&pool_timeout=20")
		return
	}
	q := u.Query()
	host := strings.ToLower(u.Hostname())
	port := u.Port()
	if port == "" {
		port = "5432"
	}
	isSupabase := strings.HasSuffix(host, ".supabase.com") || strings.HasSuffix(host, ".supabase.co")
	if strings.EqualFold(q.Get("pgbouncer"), "true") {
		rep.fail("env.db_url", "DATABASE_URL asks for pgbouncer=true", "host "+host+":"+port,
			"Use session mode on port 5432 without pgbouncer=true. Transaction mode was measured at five times the round trips per query.")
	} else if port == "6543" {
		rep.fail("env.db_url", "DATABASE_URL uses the transaction-mode port", "host "+host+":6543", "Use port 5432 (session mode).")
	} else {
		rep.pass("env.db_url", "DATABASE_URL shape", "host "+host+":"+port+", session mode")
	}
	if cl := q.Get("connection_limit"); cl == "" {
		rep.warn("env.db_pool", "DATABASE_URL has no connection_limit", "the client picks its own pool size from the CPU count",
			"Append connection_limit=10&pool_timeout=20, and check the database's max_connections first: the pool, doubled during a deploy overlap, must fit under it.")
	} else if n, err := strconv.Atoi(cl); err != nil || n < 1 {
		rep.fail("env.db_pool", "DATABASE_URL connection_limit", fmt.Sprintf("is %q", cl), "Use a whole number; the measured production value is 10.")
	} else {
		rep.info("env.db_pool", "DATABASE_URL pool", fmt.Sprintf("connection_limit=%d, pool_timeout=%s - confirm (2 x replicas x limit) fits under the database's max_connections", n, orDash(q.Get("pool_timeout"))))
	}
	if m := q.Get("sslmode"); strings.HasPrefix(m, "verify") {
		rep.warn("env.db_tls", "DATABASE_URL uses sslmode="+m, "the database client ignores this spelling, so the server's identity would NOT be verified",
			"Use sslaccept=strict&sslcert=<path to the CA file> instead.")
	}
	cert := q.Get("sslcert")
	if !isSupabase && strings.Contains(cert, "supabase") {
		rep.fail("env.db_tls", "DATABASE_URL pins the current provider's CA for a different host", "host "+host+" with sslcert="+cert,
			"The image ships only the current database provider's root certificate. A different database needs its own CA file in the image (or mounted) and sslcert pointing at it.")
	} else if !isSupabase && q.Get("sslaccept") == "" && !isLocalHost(u.Host) && !isPrivateName(host) {
		rep.warn("env.db_tls", "DATABASE_URL does not verify the database's identity", "host "+host+", no sslaccept=strict",
			"Across any network you do not fully control, add sslaccept=strict&sslcert=<CA file>.")
	}

	checkBootCA(rep, env, "DATABASE_URL", cert)

	d, ok := env.get("DIRECT_URL")
	if !ok || looksLikePlaceholder(d) {
		return
	}
	du, err := url.Parse(d)
	if err != nil || du.Host == "" {
		rep.fail("env.direct_url", "DIRECT_URL", "is not a postgresql:// address", "The boot-time migration step connects with it.")
		return
	}
	checkBootCA(rep, env, "DIRECT_URL", du.Query().Get("sslcert"))
	if strings.EqualFold(du.Query().Get("pgbouncer"), "true") || du.Port() == "6543" {
		rep.fail("env.direct_url", "DIRECT_URL goes through a transaction pooler", "host "+du.Hostname()+":"+du.Port(), "Migrations need a real session: use the direct or session-mode address on port 5432.")
	}
	if !strings.EqualFold(strings.TrimPrefix(du.Path, "/"), strings.TrimPrefix(u.Path, "/")) {
		rep.fail("env.direct_url", "DIRECT_URL and DATABASE_URL name different databases", strings.TrimPrefix(du.Path, "/")+" vs "+strings.TrimPrefix(u.Path, "/"),
			"Migrations would be applied to one database while the API reads another.")
	}
}

// bootCAPath is the file scripts/railway-start.sh writes DATABASE_CA_PEM to before the migrations.
const bootCAPath = "/tmp/venueos/database-ca.pem"

// checkBootCA compares the certificate file a database address names with the one the start script
// writes: naming it while nothing writes it stops the boot, and writing it while nothing names it
// leaves the certificate unused.
func checkBootCA(rep *Report, env *EnvFile, name, cert string) {
	pem, _ := env.get("DATABASE_CA_PEM")
	set := strings.TrimSpace(pem) != ""
	if cert == bootCAPath && !set {
		rep.fail("env.db_ca", name+" names the certificate file the start script writes, but DATABASE_CA_PEM is unset", "sslcert="+cert,
			"Set DATABASE_CA_PEM to the database's CA certificate (PEM text, or base64 of it), or point sslcert at a file that is mounted.")
	} else if cert != bootCAPath && set {
		rep.warn("env.db_ca", "DATABASE_CA_PEM is set but "+name+" does not use it", "sslcert="+orDash(cert),
			"Add sslaccept=strict&sslcert="+bootCAPath+" to "+name+", or remove DATABASE_CA_PEM.")
	}
}

func isPrivateName(host string) bool {
	return !strings.Contains(host, ".") || strings.HasSuffix(host, ".internal") || strings.HasSuffix(host, ".local") ||
		strings.HasPrefix(host, "10.") || strings.HasPrefix(host, "192.168.") || strings.HasSuffix(host, ".svc.cluster.local")
}

func checkOrigins(rep *Report, env *EnvFile, opt envCheckOptions) {
	if raw, ok := env.get("ALLOWED_ORIGINS"); ok && !looksLikePlaceholder(raw) {
		var bad, plain []string
		var list []string
		for _, part := range strings.Split(raw, ",") {
			p := strings.TrimSpace(part)
			if p == "" {
				continue
			}
			u, err := url.Parse(p)
			if err != nil || u.Scheme == "" || u.Host == "" || (u.Path != "" || u.RawQuery != "" || strings.HasSuffix(p, "/")) || strings.Contains(p, "*") {
				bad = append(bad, p)
				continue
			}
			if u.Scheme != "https" && !isLocalHost(u.Host) {
				plain = append(plain, p)
			}
			list = append(list, strings.ToLower(u.Scheme)+"://"+strings.ToLower(u.Host))
		}
		if len(bad) > 0 {
			rep.fail("env.origins", "ALLOWED_ORIGINS entries that can never match", strings.Join(bad, ", "),
				"Each entry is compared exactly with the browser's Origin header: scheme and host only, no path, no trailing slash, no wildcard.")
		} else {
			rep.pass("env.origins", "ALLOWED_ORIGINS shape", fmt.Sprintf("%d exact origin(s): %s", len(list), strings.Join(list, ", ")))
		}
		if len(plain) > 0 {
			rep.fail("env.origins_tls", "ALLOWED_ORIGINS contains a plain-http origin", strings.Join(plain, ", "),
				"Production cookies are Secure and SameSite=None: a plain-http web address cannot hold a session.")
		}
		if opt.WebURL != "" {
			if want, err := originOf(opt.WebURL); err == nil {
				found := false
				for _, o := range list {
					if o == want {
						found = true
					}
				}
				if !found {
					rep.fail("env.origins_web", "ALLOWED_ORIGINS does not contain the web address", "expected "+want,
						"Without it every dashboard request from the browser is refused.")
				} else if len(list) > 0 && list[0] != want {
					rep.warn("env.origins_first", "The web address is not the first ALLOWED_ORIGINS entry", "first is "+list[0],
						"The first entry seeds links in email when no web address variable is set. Put the production web address first.")
				}
			}
		}
	}

	for _, name := range []string{"APP_PUBLIC_URL", "WEB_PUBLIC_URL", "PUBLIC_WEB_URL", "PUBLIC_API_BASE_URL"} {
		v, ok := env.get(name)
		if !ok {
			switch name {
			case "APP_PUBLIC_URL":
				rep.warn("env."+strings.ToLower(name), name+" is not set", "it defaults to http://localhost:3000",
					"Every password-reset and invitation email would link to the reader's own computer.")
			case "PUBLIC_API_BASE_URL":
				rep.warn("env."+strings.ToLower(name), name+" is not set", "third-party connect flows (POS, social, roster) answer 503 without it",
					"Set it to the API's public address on the new host.")
			}
			continue
		}
		if looksLikePlaceholder(v) {
			continue
		}
		u, err := url.Parse(v)
		if err != nil || u.Host == "" {
			rep.fail("env."+strings.ToLower(name), name, "is not a URL", "Use https://host")
			continue
		}
		if isLocalHost(u.Host) {
			rep.fail("env."+strings.ToLower(name), name+" points at localhost", "", "Use the public address.")
		} else if u.Scheme != "https" {
			rep.fail("env."+strings.ToLower(name), name+" is not https", u.Scheme+"://"+u.Host, "Production cookies and passkeys require https.")
		}
	}
	if opt.APIURL != "" {
		if want, err := originOf(opt.APIURL); err == nil {
			if v, ok := env.get("PUBLIC_API_BASE_URL"); ok && !looksLikePlaceholder(v) {
				if got, err := originOf(v); err == nil && got != want {
					rep.fail("env.api_base", "PUBLIC_API_BASE_URL is not the new API address", "is "+got+", expected "+want,
						"Redirect addresses registered with third parties are built from this value.")
				} else if err == nil {
					rep.pass("env.api_base", "PUBLIC_API_BASE_URL matches the new API address", want)
				}
			}
		}
	}
}

// compareEnv judges a new environment file against the one being left. It
// prints names and "same / different", never a value.
func compareEnv(rep *Report, cat *Catalogue, oldEnv, newEnv *EnvFile) {
	names := map[string]bool{}
	for k := range oldEnv.Values {
		names[k] = true
	}
	for k := range newEnv.Values {
		names[k] = true
	}
	sorted := make([]string, 0, len(names))
	for k := range names {
		sorted = append(sorted, k)
	}
	sort.Strings(sorted)

	var carriedOK, droppedPlain, addedPlain, changedPlain, hostSame []string
	for _, name := range sorted {
		ov, inOld := oldEnv.get(name)
		nv, inNew := newEnv.get(name)
		mv := cat.lookup(name)
		move := "copy"
		if mv != nil {
			move = mv.Move
		} else if strings.HasSuffix(name, "_PREVIOUS") {
			move = "carry"
		}
		same := inOld && inNew && fingerprint(ov) == fingerprint(nv)
		switch {
		case move == "platform":
			continue
		case move == "carry" || move == "fixed":
			consequence := ""
			if mv != nil {
				consequence = mv.IfChanged
			}
			switch {
			case inOld && !inNew:
				st := Warn
				if mv != nil && mv.Critical {
					st = Fail
				}
				rep.add("cmp."+name, st, name+" was not carried over", "set on the current platform, absent from the new file. "+consequence, "Copy the value across unchanged.")
			case inOld && inNew && !same:
				st := Warn
				if mv != nil && mv.Critical {
					st = Fail
				}
				rep.add("cmp."+name, st, name+" has a DIFFERENT value on the new host", consequence, "Copy the current value across exactly. If the change is deliberate, it is a rotation and follows docs/SECRET-ROTATION.md, not a move.")
			case same:
				carriedOK = append(carriedOK, name)
			case !inOld && inNew:
				addedPlain = append(addedPlain, name)
			}
		case move == "host" || move == "review":
			switch {
			case inOld && !inNew:
				rep.warn("cmp."+name, name+" is missing from the new file", "it is set on the current platform", "Set it for the new host.")
			case same:
				hostSame = append(hostSame, name)
			}
		default:
			switch {
			case inOld && !inNew:
				droppedPlain = append(droppedPlain, name)
			case !inOld && inNew:
				addedPlain = append(addedPlain, name)
			case inOld && inNew && !same:
				changedPlain = append(changedPlain, name)
			}
		}
	}
	if len(carriedOK) > 0 {
		rep.pass("cmp.carried", fmt.Sprintf("%d carry-over values are identical", len(carriedOK)), strings.Join(carriedOK, ", "))
	}
	if len(hostSame) > 0 {
		rep.info("cmp.host_same", "Address-bearing values that did NOT change", strings.Join(hostSame, ", ")+
			" - correct for whatever is staying where it is (the database and storage in a compute-only move); wrong for anything that moved")
	}
	if len(droppedPlain) > 0 {
		rep.warn("cmp.dropped", fmt.Sprintf("%d settings on the current platform are absent from the new file", len(droppedPlain)), strings.Join(droppedPlain, ", "),
			"Most are switches that change how screens behave. A missing one silently reverts that behaviour to its default on the new host - carry each over or decide not to, by name.")
	}
	if len(changedPlain) > 0 {
		rep.warn("cmp.changed", fmt.Sprintf("%d ordinary settings have a different value", len(changedPlain)), strings.Join(changedPlain, ", "),
			"A move is not the moment to change behaviour. Make them equal, or note why each differs.")
	}
	if len(addedPlain) > 0 {
		rep.info("cmp.added", fmt.Sprintf("%d settings exist only in the new file", len(addedPlain)), strings.Join(addedPlain, ", "))
	}
}

// writeEnvTemplate writes a starting environment file for the API on a new host.
// mode "migrate": the new host will serve the EXISTING database - every secret
// is a marker to be replaced with the current platform's value.
// mode "fresh": an empty database (a staging copy, a rehearsal) - secrets are
// generated here and now, and must never be used with production data.
func writeEnvTemplate(cat *Catalogue, path, mode, apiURL, webURL string, force bool) error {
	if mode != "migrate" && mode != "fresh" {
		return fmt.Errorf("mode must be migrate or fresh")
	}
	if _, err := os.Stat(path); err == nil && !force {
		return fmt.Errorf("%s already exists - choose another name or pass --force", path)
	}
	apiOrigin, webOrigin := "<<the API's public https address on the new host>>", "<<the web app's public https address>>"
	if apiURL != "" {
		o, err := originOf(apiURL)
		if err != nil {
			return fmt.Errorf("--api-url: %v", err)
		}
		apiOrigin = o
	}
	if webURL != "" {
		o, err := originOf(webURL)
		if err != nil {
			return fmt.Errorf("--web-url: %v", err)
		}
		webOrigin = o
	}
	var b strings.Builder
	w := func(format string, a ...interface{}) { fmt.Fprintf(&b, format+"\n", a...) }
	comment := func(s string) {
		for _, line := range wrap(s, 86) {
			w("# %s", line)
		}
	}
	w("# VenueOS API - environment for a new host")
	w("# Written by venueos-handover %s, mode: %s", versionString(), mode)
	w("#")
	if mode == "migrate" {
		comment("MIGRATE mode: this host will serve the existing database and the screens already in the field. Every <<COPY ...>> marker is replaced with the value from the current platform, exactly. Generating a new value for any of them is a rotation, not a move, and strands screens or stored credentials.")
	} else {
		comment("FRESH mode: for an EMPTY database only (staging, a rehearsal). The secrets below were generated on this machine. Never point this file at production data: nothing encrypted under the production keys could be read.")
	}
	w("#")
	comment("Keep this file out of version control and out of chat, tickets and email. Check it with: venueos-handover env check <this file>")
	w("")
	w("NODE_ENV=production")
	w("")

	isBoot := func(name string) bool {
		for _, n := range cat.BootRequired {
			if n == name {
				return true
			}
		}
		return false
	}
	const copyMarker = "<<COPY UNCHANGED from the current platform>>"
	w("# ---------------------------------------------------------------------------")
	w("# 1. Secrets that hold the fleet and the stored data together")
	w("# ---------------------------------------------------------------------------")
	for _, v := range cat.varsByMove("carry") {
		if !v.Critical && !v.SharedWithWeb && v.Generate == "" {
			continue
		}
		w("")
		comment(v.Why)
		if mode == "migrate" {
			comment("If it changes: " + v.IfChanged)
		}
		switch {
		case mode == "fresh" && v.Generate == "hex32":
			w("%s=%s", v.Name, randomHex(32))
		case mode == "fresh":
			w("# %s=", v.Name)
		case isBoot(v.Name):
			w("%s=%s", v.Name, copyMarker)
		default:
			w("# %s=%s", v.Name, copyMarker)
			comment("Uncomment if it is set on the current platform.")
		}
	}
	w("")
	w("# ---------------------------------------------------------------------------")
	w("# 2. Addresses - what actually differs on the new host")
	w("# ---------------------------------------------------------------------------")
	w("")
	if mode == "migrate" {
		comment("While the database stays where it is, DATABASE_URL and DIRECT_URL are copied unchanged. Session mode, port 5432, never pgbouncer=true.")
		w("DATABASE_URL=<<COPY UNCHANGED from the current platform>>")
		w("DIRECT_URL=<<COPY UNCHANGED from the current platform>>")
	} else {
		comment("An empty PostgreSQL 17 or newer. Both variables may hold the same address.")
		w("DATABASE_URL=<<postgresql://user:password@host:5432/venueos?connection_limit=10&pool_timeout=20>>")
		w("DIRECT_URL=<<postgresql://user:password@host:5432/venueos>>")
	}
	w("")
	comment("Redis on the new host: password, persistence, maxmemory-policy noeviction.")
	w("REDIS_URL=<<redis://default:password@host:6379>>")
	w("")
	comment("The renderer service's private address on the new host (it has no public address and needs no secret).")
	w("RENDERER_URL=<<http://renderer.internal:8080>>")
	w("")
	comment("Exact origins, comma-separated, no trailing slash. The production web address goes first.")
	w("ALLOWED_ORIGINS=%s", webOrigin)
	w("APP_PUBLIC_URL=%s", webOrigin)
	w("WEB_PUBLIC_URL=%s", webOrigin)
	w("PUBLIC_API_BASE_URL=%s", apiOrigin)
	w("")
	comment("How many proxies stand between the internet and this container on the NEW platform. The current platform's measured value is 2; do not copy it without counting.")
	w("TRUSTED_PROXY_HOPS=<<count them>>")
	w("")
	if mode == "migrate" {
		comment("Storage stays in the current project until it is moved on purpose: copy both unchanged.")
		w("SUPABASE_URL=<<COPY UNCHANGED from the current platform>>")
		w("SUPABASE_SERVICE_ROLE_KEY=<<COPY UNCHANGED from the current platform>>")
	} else {
		comment("Storage is optional for a rehearsal; without it uploads fail and everything else runs.")
		w("# SUPABASE_URL=")
		w("# SUPABASE_SERVICE_ROLE_KEY=")
	}
	w("")
	comment("Set by the deploy step on EVERY deploy, not by hand: the commit being deployed. The current platform injects this by itself; without it the API reports its commit as 'dev' and no deploy can be proven to have landed.")
	w("# GIT_COMMIT_SHA=")
	w("")
	w("# ---------------------------------------------------------------------------")
	w("# 3. Provider keys - copy each one that is set on the current platform")
	w("# ---------------------------------------------------------------------------")
	for _, v := range cat.varsByMove("carry") {
		if v.Critical || v.SharedWithWeb || v.Generate != "" || v.Name == "SUPABASE_SERVICE_ROLE_KEY" {
			continue
		}
		w("# %s=    # %s", v.Name, v.Why)
	}
	w("")
	w("# ---------------------------------------------------------------------------")
	w("# 4. Everything else")
	w("# ---------------------------------------------------------------------------")
	if mode == "migrate" {
		comment("Copy EVERY other variable set on the current platform, unchanged - the player switches (PLAYER_*), feature switches (FF_*), limits and alert addresses. Each one changes how screens behave; a missing one silently reverts to its default. Then prove nothing was lost: venueos-handover env compare <export of the current platform> <this file>")
	} else {
		comment("Nothing else is needed for the API to boot. docs/ENVIRONMENT.md (in the handover pack) lists every switch and its default.")
	}
	return os.WriteFile(path, []byte(b.String()), 0o600)
}

func randomHex(n int) string {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		panic("no secure random source: " + err.Error())
	}
	return hex.EncodeToString(buf)
}

func joinInts(xs []int) string {
	parts := make([]string, len(xs))
	for i, x := range xs {
		parts[i] = strconv.Itoa(x)
	}
	return strings.Join(parts, ", ")
}

func uniq(xs []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, x := range xs {
		if !seen[x] {
			seen[x] = true
			out = append(out, x)
		}
	}
	sort.Strings(out)
	return out
}

func orDash(s string) string {
	if s == "" {
		return "unset"
	}
	return s
}
