package main

import (
	"bytes"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// db copy / db compare move the database to a new PostgreSQL server and prove
// the copy is complete.
//
// Rules this file keeps:
//   - The SOURCE is only ever read (pg_dump and SELECT).
//   - The TARGET must be empty. Nothing here overwrites, drops or cleans.
//   - The restore is one transaction: it lands whole or not at all.
//   - Only schema `public` travels. That is where the application's 112 tables,
//     its migration history and its audit-log triggers live. The source
//     platform's own schemas (auth, storage, extensions, ...) and its event
//     triggers are not the product and do not restore on a plain PostgreSQL.
//   - A connection string is never printed and never placed on a command line:
//     the PostgreSQL client tools run in a container and receive it through the
//     environment.

type dbOptions struct {
	FromFile, ToFile string // environment files; DIRECT_URL (else DATABASE_URL) is read from each
	FromCA, ToCA     string // optional CA certificate files, to verify the servers
	PGImage          string // image that provides pg_dump / pg_restore / psql
	Network          string // docker network for the client container (rehearsals)
	WorkDir          string
	KeepDump         bool
	SourceLive       bool // a practice copy while the source is still being written
	CountsOnly       bool

	// Set directly by the move rehearsal instead of the files.
	fromURL, toURL, toAppURL string
}

type dbEnd struct {
	label   string // "source" / "target"
	raw     string
	libpq   string
	display string // user@host:port/db - never the password
	host    string
	port    string
	db      string
	user    string
	caFile  string
	unsafe  bool // encrypted but the certificate is not verified
}

var prismaOnlyParams = map[string]bool{"connection_limit": true, "pool_timeout": true, "pgbouncer": true, "schema": true,
	"sslaccept": true, "sslcert": true, "sslidentity": true, "sslpassword": true, "connect_timeout": true, "socket_timeout": true,
	"statement_cache_size": true}

// toLibpq turns the application's (Prisma) connection string into one the
// PostgreSQL client tools accept. Prisma-only parameters are dropped.
func toLibpq(label, raw, caFile string) (*dbEnd, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "postgresql" && u.Scheme != "postgres") || u.Hostname() == "" {
		return nil, fmt.Errorf("the %s connection string is not a postgresql:// address", label)
	}
	e := &dbEnd{label: label, raw: raw, host: u.Hostname(), port: orDefault(u.Port(), "5432"), db: strings.TrimPrefix(u.Path, "/"), caFile: caFile}
	if u.User != nil {
		e.user = u.User.Username()
	}
	if e.db == "" {
		return nil, fmt.Errorf("the %s connection string names no database", label)
	}
	q := url.Values{}
	for k, v := range u.Query() {
		if !prismaOnlyParams[k] && len(v) > 0 {
			q.Set(k, v[0])
		}
	}
	switch {
	case caFile != "":
		q.Set("sslmode", "verify-full")
		q.Set("sslrootcert", "/ca/"+label+".crt")
	case q.Get("sslmode") != "":
	case isLocalHost(e.host) || !strings.Contains(e.host, "."):
		// a container name or this machine: leave libpq's default
	default:
		q.Set("sslmode", "require")
		e.unsafe = true
	}
	out := *u
	out.Scheme = "postgresql"
	out.RawQuery = q.Encode()
	e.libpq = out.String()
	e.display = fmt.Sprintf("%s@%s:%s/%s", orDash(e.user), e.host, e.port, e.db)
	return e, nil
}

type dbMove struct {
	opt      dbOptions
	rep      *Report
	src, tgt *dbEnd
	work     string
}

// pg runs a shell script inside the client image. $PGURL is the server it talks to.
func (m *dbMove) pg(end *dbEnd, script string, extraEnv ...string) (string, error) {
	args := []string{"run", "--rm", "-e", "PGURL", "-e", "PGOPTIONS", "-e", "SQL"}
	if m.opt.Network != "" {
		args = append(args, "--network", m.opt.Network)
	}
	if m.work != "" {
		args = append(args, "-v", m.work+":/work")
	}
	for _, e := range []*dbEnd{m.src, m.tgt} {
		if e != nil && e.caFile != "" {
			if abs, err := filepath.Abs(e.caFile); err == nil {
				args = append(args, "-v", abs+":/ca/"+e.label+".crt:ro")
			}
		}
	}
	args = append(args, m.opt.PGImage, "sh", "-c", script)
	cmd := exec.Command("docker", args...)
	// One fixed session shape on both servers, so a row reads as the same text on each.
	cmd.Env = append(os.Environ(), "PGURL="+end.libpq, "PGOPTIONS=-c timezone=UTC -c datestyle=ISO -c extra_float_digits=1 -c bytea_output=hex")
	cmd.Env = append(cmd.Env, extraEnv...)
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(errb.String())
		if msg == "" {
			msg = err.Error()
		}
		return strings.TrimSpace(out.String()), fmt.Errorf("%s", m.redact(clip(msg, 600)))
	}
	return strings.TrimSpace(out.String()), nil
}

func (m *dbMove) sql(end *dbEnd, query string) (string, error) {
	return m.pg(end, `psql "$PGURL" -X -q -v ON_ERROR_STOP=1 -At -c "$SQL"`, "SQL="+query)
}

// redact removes both connection strings and their passwords from text about to be shown.
func (m *dbMove) redact(s string) string {
	for _, e := range []*dbEnd{m.src, m.tgt} {
		if e == nil {
			continue
		}
		for _, raw := range []string{e.raw, e.libpq} {
			s = strings.ReplaceAll(s, raw, "<"+e.label+" connection>")
			if u, err := url.Parse(raw); err == nil && u.User != nil {
				if pw, ok := u.User.Password(); ok && len(pw) >= 4 {
					s = strings.ReplaceAll(s, pw, "<password>")
					s = strings.ReplaceAll(s, url.QueryEscape(pw), "<password>")
				}
			}
		}
	}
	return s
}

type dbFacts struct {
	versionNum                 int
	version, encoding, collate string
	tables                     int
	sizeBytes                  int64
	role                       string
	super, bypassRLS           bool
	canCreate, hasPublic       bool
	rlsTables, notOwned        int
}

const factsSQL = `select concat_ws('|',
 current_setting('server_version_num'), current_setting('server_version'), pg_encoding_to_char(d.encoding), d.datcollate,
 (select count(*) from pg_tables where schemaname='public'), pg_database_size(current_database()), current_user,
 (select rolsuper::int from pg_roles where rolname=current_user), (select rolbypassrls::int from pg_roles where rolname=current_user),
 coalesce((select has_schema_privilege(current_user, n.oid, 'CREATE')::int from pg_namespace n where n.nspname='public'), 0),
 (select count(*) from pg_namespace where nspname='public'),
 (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relrowsecurity),
 (select count(*) from pg_tables where schemaname='public' and tableowner<>current_user))
 from pg_database d where d.datname=current_database()`

func (m *dbMove) facts(end *dbEnd) (*dbFacts, error) {
	out, err := m.sql(end, factsSQL)
	if err != nil {
		return nil, err
	}
	p := strings.Split(out, "|")
	if len(p) != 13 {
		return nil, fmt.Errorf("unexpected answer from the %s server", end.label)
	}
	n := func(i int) int { v, _ := strconv.Atoi(p[i]); return v }
	size, _ := strconv.ParseInt(p[5], 10, 64)
	return &dbFacts{versionNum: n(0), version: p[1], encoding: p[2], collate: p[3], tables: n(4), sizeBytes: size, role: p[6],
		super: p[7] == "1", bypassRLS: p[8] == "1", canCreate: p[9] == "1", hasPublic: p[10] == "1", rlsTables: n(11), notOwned: n(12)}, nil
}

type tableState struct {
	rows string
	hash string
}

// tableStates returns, for every table in schema public, its exact row count and
// (unless countsOnly) an order-independent fingerprint of every row. Only counts
// and fingerprints leave the server - never a row.
func (m *dbMove) tableStates(end *dbEnd, countsOnly bool) (map[string]tableState, error) {
	inner := `'select count(*)::text as c from public.%I'`
	if !countsOnly {
		inner = `'select count(*)::text || '':'' || md5(coalesce(string_agg(h, '''' order by h), '''')) as c from (select md5(t::text) as h from public.%I t) s'`
	}
	q := `select table_name || '|' || (xpath('/row/c/text()', query_to_xml(format(` + inner + `, table_name), false, true, '')))[1]::text
 from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1`
	out, err := m.sql(end, q)
	if err != nil {
		return nil, err
	}
	res := map[string]tableState{}
	for _, line := range strings.Split(out, "\n") {
		name, val, ok := strings.Cut(strings.TrimSpace(line), "|")
		if !ok {
			continue
		}
		rows, hash, _ := strings.Cut(val, ":")
		res[name] = tableState{rows: rows, hash: hash}
	}
	return res, nil
}

const objectsSQL = `select concat_ws('|',
 (select count(*) from pg_indexes where schemaname='public'),
 (select count(*) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public'),
 (select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal),
 (select count(*) from pg_sequences where schemaname='public'),
 (select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relname='audit_logs' and not t.tgisinternal))`

func openEnds(rep *Report, opt dbOptions) (src, tgt *dbEnd, appURL string, ok bool) {
	read := func(label, file, direct string) (string, string, bool) {
		if direct != "" {
			return direct, "", true
		}
		env, err := parseEnvFile(file)
		if err != nil {
			rep.fail("db."+label, "Read "+filepath.Base(file), err.Error(), "")
			return "", "", false
		}
		app, _ := env.get("DATABASE_URL")
		if v, has := env.get("DIRECT_URL"); has {
			return v, app, true
		}
		if app != "" {
			return app, app, true
		}
		rep.fail("db."+label, "Read "+filepath.Base(file), "neither DIRECT_URL nor DATABASE_URL is set in it", "Put the "+label+" database's connection string in the file as DIRECT_URL.")
		return "", "", false
	}
	sraw, _, ok1 := read("source", opt.FromFile, opt.fromURL)
	traw, app, ok2 := read("target", opt.ToFile, opt.toURL)
	if !ok1 || !ok2 {
		return nil, nil, "", false
	}
	if opt.toAppURL != "" {
		app = opt.toAppURL
	}
	var err error
	if src, err = toLibpq("source", sraw, opt.FromCA); err != nil {
		rep.fail("db.source", "Source connection", err.Error(), "")
		return nil, nil, "", false
	}
	if tgt, err = toLibpq("target", traw, opt.ToCA); err != nil {
		rep.fail("db.target", "Target connection", err.Error(), "")
		return nil, nil, "", false
	}
	if src.host == tgt.host && src.port == tgt.port && src.db == tgt.db {
		rep.fail("db.same", "Source and target are different databases", "both files name "+src.host+":"+src.port+"/"+src.db,
			"The second file must hold the NEW server's connection string.")
		return nil, nil, "", false
	}
	return src, tgt, app, true
}

func (m *dbMove) describe(end *dbEnd, f *dbFacts) string {
	return fmt.Sprintf("%s - PostgreSQL %s, %s, collation %s, %d tables, %.0f MB, connected as %s", end.display, f.version, f.encoding, f.collate,
		f.tables, float64(f.sizeBytes)/1048576, f.role)
}

func (m *dbMove) connect(end *dbEnd) *dbFacts {
	f, err := m.facts(end)
	if err != nil {
		fix := "Check the address, the password, and that this machine is allowed to reach the server."
		if strings.Contains(err.Error(), "docker") || strings.Contains(err.Error(), "Cannot connect") {
			fix = "This command runs PostgreSQL's own tools in a container: start Docker, then run it again."
		}
		m.rep.fail("db."+end.label, "Connect to the "+end.label, err.Error(), fix)
		return nil
	}
	if end.unsafe {
		m.rep.warn("db."+end.label+"_tls", "The "+end.label+" connection is encrypted but its certificate is not verified", end.host,
			"Pass the server's CA certificate with --"+map[string]string{"source": "from", "target": "to"}[end.label]+"-ca FILE to verify it.")
	}
	return f
}

// runDBCopy: dump the source, restore into the empty target, prove they match.
func runDBCopy(rep *Report, opt dbOptions) {
	src, tgt, appURL, ok := openEnds(rep, opt)
	if !ok {
		return
	}
	m := &dbMove{opt: opt, rep: rep, src: src, tgt: tgt}
	if _, err := exec.LookPath("docker"); err != nil {
		rep.fail("db.docker", "Docker is available", "the docker command is not on this machine", "PostgreSQL's own tools run in a container. Install Docker, or run pg_dump / pg_restore by hand as the handover document describes.")
		return
	}
	sf := m.connect(src)
	if sf == nil {
		return
	}
	rep.info("db.source", "Source (read only)", m.describe(src, sf))
	tf := m.connect(tgt)
	if tf == nil {
		return
	}
	rep.info("db.target", "Target", m.describe(tgt, tf))

	// --- refusals -----------------------------------------------------------
	if sf.tables == 0 {
		rep.fail("db.src_empty", "The source holds the application's tables", "schema public is empty on the source", "Is this the right server and database?")
		return
	}
	if tf.tables != 0 {
		rep.fail("db.tgt_empty", "The target is empty", fmt.Sprintf("%d tables already exist in schema public", tf.tables),
			"This tool never overwrites. Create a new, empty database on the new server for the copy (if this is a leftover from a practice run, the DBA drops and recreates that database).")
		return
	}
	rep.pass("db.tgt_empty", "The target is empty", "no tables in schema public - nothing can be overwritten")
	if tf.versionNum/10000 < sf.versionNum/10000 {
		rep.fail("db.version", "The target is not older than the source", fmt.Sprintf("source %s, target %s", sf.version, tf.version),
			"A dump does not restore into an older major version. The new server must run PostgreSQL "+strconv.Itoa(sf.versionNum/10000)+" or newer.")
		return
	}
	rep.pass("db.version", "The target is not older than the source", fmt.Sprintf("source %s, target %s", sf.version, tf.version))
	if !tf.canCreate && tf.hasPublic {
		rep.fail("db.rights", "The target role may create tables", tf.role+" has no CREATE right on schema public",
			"Have the DBA make "+tf.role+" the owner of the database (CREATE DATABASE ... OWNER "+tf.role+"), or run: GRANT ALL ON SCHEMA public TO "+tf.role+".")
		return
	}
	if sf.encoding != tf.encoding {
		rep.fail("db.encoding", "Same character encoding", "source "+sf.encoding+", target "+tf.encoding, "Create the target database with ENCODING '"+sf.encoding+"'.")
		return
	}
	if sf.collate != tf.collate {
		rep.warn("db.collation", "Collation differs", "source "+sf.collate+", target "+tf.collate,
			"The data restores, but text sorts differently (names in lists, anything ordered by a text column). To match production create the database with LC_COLLATE '"+sf.collate+"'.")
	}
	clientMajor, err := m.pg(src, `pg_dump --version | sed 's/[^0-9]*\([0-9]*\).*/\1/'`)
	if cm, _ := strconv.Atoi(clientMajor); err != nil || cm < sf.versionNum/10000 {
		rep.fail("db.client", "The client tools are new enough", "pg_dump "+clientMajor+" from "+opt.PGImage+" cannot dump a PostgreSQL "+strconv.Itoa(sf.versionNum/10000)+" server",
			"Pass --pg-image postgres:"+strconv.Itoa(maxInt(sf.versionNum, tf.versionNum)/10000)+"-alpine")
		return
	}

	// --- dump ---------------------------------------------------------------
	work, err := filepath.Abs(orDefault(opt.WorkDir, "venueos-db-move"))
	if err == nil {
		err = os.MkdirAll(work, 0o700)
	}
	if err != nil {
		rep.fail("db.work", "Working folder", errString(err), "Pass --work DIR with a folder this user can write.")
		return
	}
	m.work = work
	dump := filepath.Join(work, "venueos.dump")
	if !opt.KeepDump {
		defer func() { os.Remove(dump); os.Remove(filepath.Join(work, "toc.list")); os.Remove(work) }()
	}
	fmt.Printf("  dumping schema public from the source (%.0f MB database) ...\n", float64(sf.sizeBytes)/1048576)
	if _, err := m.pg(src, `umask 077; pg_dump "$PGURL" --format=custom --no-owner --no-privileges --schema=public --file=/work/venueos.dump`); err != nil {
		rep.fail("db.dump", "Dump the source", err.Error(), "Nothing was written to the target.")
		return
	}
	st, _ := os.Stat(dump)
	var dumpMB float64
	if st != nil {
		dumpMB = float64(st.Size()) / 1048576
	}
	rep.pass("db.dump", "Dump the source", fmt.Sprintf("schema public, %.1f MB compressed; the source was only read", dumpMB))

	// --- restore ------------------------------------------------------------
	// A dump of one schema starts with CREATE SCHEMA public, which every new
	// database already has; that single entry is left out. Everything else is
	// restored in one transaction with the first error fatal.
	filter := `grep -vE "^[0-9]+; [0-9]+ [0-9]+ (SCHEMA - public|COMMENT - SCHEMA public) "`
	if !tf.hasPublic {
		filter = "cat"
	}
	fmt.Println("  restoring into the target in a single transaction ...")
	if _, err := m.pg(tgt, `pg_restore -l /work/venueos.dump | `+filter+` > /work/toc.list && pg_restore --no-owner --no-privileges --exit-on-error --single-transaction -L /work/toc.list -d "$PGURL" /work/venueos.dump`); err != nil {
		rep.fail("db.restore", "Restore into the target", err.Error(),
			"The restore is one transaction, so the target is still empty. Fix the cause above and run this again.")
		return
	}
	rep.pass("db.restore", "Restore into the target", "one transaction, first error fatal - it landed whole")

	m.compare(sf, appURL)
	if opt.KeepDump {
		rep.info("db.dumpfile", "The dump was kept (--keep-dump)", dump+" - it is a complete copy of the database: store it like a production credential, then delete it.")
	}
}

// runDBCompare: prove a target matches a source, without changing either.
func runDBCompare(rep *Report, opt dbOptions) {
	src, tgt, appURL, ok := openEnds(rep, opt)
	if !ok {
		return
	}
	m := &dbMove{opt: opt, rep: rep, src: src, tgt: tgt}
	sf := m.connect(src)
	if sf == nil {
		return
	}
	rep.info("db.source", "Source (read only)", m.describe(src, sf))
	tf := m.connect(tgt)
	if tf == nil {
		return
	}
	rep.info("db.target", "Target (read only)", m.describe(tgt, tf))
	m.compare(sf, appURL)
}

func (m *dbMove) compare(sf *dbFacts, appURL string) {
	rep := m.rep
	tf, err := m.facts(m.tgt)
	if err != nil {
		rep.fail("db.target", "Read the target after the restore", err.Error(), "")
		return
	}
	bad := func(id, title, detail, fix string) {
		if m.opt.SourceLive {
			rep.warn(id, title, detail, "Expected while the source is still being written (--source-live). At the real cut-over stop the API first; then every line must match.")
		} else {
			rep.fail(id, title, detail, fix)
		}
	}

	// Row counts and row fingerprints, table by table.
	fmt.Println("  comparing every table on both servers ...")
	ss, err1 := m.tableStates(m.src, m.opt.CountsOnly)
	ts, err2 := m.tableStates(m.tgt, m.opt.CountsOnly)
	if err1 != nil || err2 != nil {
		rep.fail("db.rows", "Compare the tables", errString(err1)+" "+errString(err2), "")
		return
	}
	var missing, countDiff, hashDiff []string
	var rows int64
	for name, s := range ss {
		t, ok := ts[name]
		n, _ := strconv.ParseInt(s.rows, 10, 64)
		rows += n
		switch {
		case !ok:
			missing = append(missing, name)
		case s.rows != t.rows:
			countDiff = append(countDiff, fmt.Sprintf("%s (%s -> %s)", name, s.rows, t.rows))
		case s.hash != t.hash:
			hashDiff = append(hashDiff, name)
		}
	}
	sort.Strings(missing)
	sort.Strings(countDiff)
	sort.Strings(hashDiff)

	// The trap that makes a perfect copy look empty: row-level security is on
	// for every table with no policy, so only the tables' owner (or a role with
	// BYPASSRLS) sees rows.
	allZero := len(countDiff) > 0 && len(countDiff) >= len(ss)-countEmpty(ss)
	if allZero && tf.rlsTables > 0 && !tf.super && !tf.bypassRLS && tf.notOwned > 0 {
		rep.fail("db.rls", "The connecting role can see the rows", fmt.Sprintf("row-level security is on for %d tables and %s does not own them: every table reads as empty", tf.rlsTables, tf.role),
			"The application must connect as the role that owns the tables. Either connect as the owner, or have the DBA run ALTER TABLE ... OWNER TO "+tf.role+" for every table in schema public. (Do not 'fix' this by re-pairing screens: the data is there.)")
		return
	}
	switch {
	case len(missing) > 0:
		bad("db.tables", "Every table exists on the target", fmt.Sprintf("%d missing: %s", len(missing), clip(strings.Join(missing, ", "), 300)), "The restore is incomplete. Do not go live on this database.")
	default:
		rep.pass("db.tables", "Every table exists on the target", fmt.Sprintf("%d of %d", len(ss), len(ss)))
	}
	if len(countDiff) > 0 {
		bad("db.rows", "Every table has the same number of rows", fmt.Sprintf("%d differ: %s", len(countDiff), clip(strings.Join(countDiff, ", "), 400)),
			"Rows were written to the source after the dump, or the restore is incomplete. Stop the API, empty the target and copy again.")
	} else {
		rep.pass("db.rows", "Every table has the same number of rows", fmt.Sprintf("%d rows in %d tables, counted exactly on both servers", rows, len(ss)))
	}
	switch {
	case m.opt.CountsOnly:
		rep.skip("db.content", "Every row is identical", "skipped (--counts-only)")
	case len(hashDiff) > 0:
		bad("db.content", "Every row is identical", fmt.Sprintf("same count, different content in %d: %s", len(hashDiff), clip(strings.Join(hashDiff, ", "), 400)),
			"A row changed on the source after the dump, or a value did not survive the copy. Stop the API, empty the target and copy again; if it repeats, compare that table by hand before going live.")
	case len(countDiff) == 0 && len(missing) == 0:
		rep.pass("db.content", "Every row is identical", fmt.Sprintf("a fingerprint of every row of every table matches (%d tables)", len(ss)))
	}

	// The objects a row count cannot see.
	so, _ := m.sql(m.src, objectsSQL)
	to, _ := m.sql(m.tgt, objectsSQL)
	sp, tp := strings.Split(so, "|"), strings.Split(to, "|")
	if len(sp) == 5 && len(tp) == 5 {
		names := []string{"indexes", "constraints", "triggers", "sequences"}
		var diff []string
		for i, n := range names {
			if sp[i] != tp[i] {
				diff = append(diff, fmt.Sprintf("%s %s -> %s", n, sp[i], tp[i]))
			}
		}
		if len(diff) > 0 {
			rep.fail("db.objects", "Indexes, constraints, triggers and sequences match", strings.Join(diff, "; "), "The schema did not restore completely. Do not go live on this database.")
		} else {
			rep.pass("db.objects", "Indexes, constraints, triggers and sequences match", fmt.Sprintf("%s indexes, %s constraints, %s triggers, %s sequences", sp[0], sp[1], sp[2], sp[3]))
		}
		if tp[4] == "0" {
			rep.fail("db.audit", "The audit log is still append-only", "no protecting trigger on audit_logs on the target", "The record of who triggered an alert must be immutable. Do not go live on this database.")
		} else {
			rep.pass("db.audit", "The audit log is still append-only", tp[4]+" protecting triggers travelled with the data")
		}
	}
	mig, _ := m.sql(m.tgt, `select count(*) filter (where finished_at is not null and rolled_back_at is null) || ' applied, newest ' || max(migration_name) from _prisma_migrations`)
	rep.info("db.migrations", "Migration history on the target", mig+" - the API will apply only what is newer than this when it boots")

	// Row-level security and the role the APPLICATION will use.
	if tf.rlsTables > 0 {
		who := fmt.Sprintf("row-level security is enabled on %d tables (it travelled with the data; there are no policies)", tf.rlsTables)
		switch {
		case tf.super || tf.bypassRLS || tf.notOwned == 0:
			rep.pass("db.rls", "The connecting role can see the rows", who+"; "+tf.role+" owns the tables or bypasses it")
		default:
			rep.warn("db.rls", "Row-level security and table ownership", who+fmt.Sprintf("; %s does not own %d of them", tf.role, tf.notOwned),
				"The application must connect as the tables' owner, or it will see empty tables.")
		}
	}
	if appURL != "" {
		if app, err := toLibpq("target", appURL, m.opt.ToCA); err == nil && (app.user != m.tgt.user || app.host != m.tgt.host || app.db != m.tgt.db || app.port != m.tgt.port) {
			want := ts["_prisma_migrations"].rows
			got, err := m.sql(app, `select count(*) from _prisma_migrations`)
			switch {
			case err != nil:
				rep.fail("db.app_role", "The application's own connection (DATABASE_URL) works", app.display+": "+err.Error(), "DATABASE_URL in the new file must reach the same database the copy went into.")
			case got != want:
				rep.fail("db.app_role", "The application's own connection (DATABASE_URL) sees the data", fmt.Sprintf("%s sees %s migration rows, the copy has %s", app.display, got, want),
					"DATABASE_URL names a different role or database than DIRECT_URL. With row-level security on, a role that does not own the tables sees nothing - the screens would look deleted. Use the owning role in both.")
			default:
				rep.pass("db.app_role", "The application's own connection (DATABASE_URL) sees the data", app.display)
			}
		}
	}
}

func countEmpty(m map[string]tableState) int {
	n := 0
	for _, s := range m {
		if s.rows == "0" {
			n++
		}
	}
	return n
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
