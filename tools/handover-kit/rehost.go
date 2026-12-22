package main

import (
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// db rehost rewrites the storage host inside the NEW database after the files
// have been copied to the new storage. Uploaded files are stored as absolute
// URLs in a few dozen columns (text, JSON and text arrays); a screen or a
// browser fetches exactly what is stored, so every one of them has to name the
// new host before the old storage is switched off.
//
// Rules this file keeps:
//   - It only ever touches the TARGET, and refuses a target that looks like the
//     old platform's own database.
//   - Without --apply it changes nothing: it lists what it would change.
//   - With --apply every column changes in one transaction or none does.
//   - The audit log is never touched. It is append-only by design and records
//     what the address was when the event happened.

type rehostOptions struct {
	dbOptions
	OldHost, NewHost string
	Apply            bool
}

var hostnameRE = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`)

// The tables db rehost leaves alone: history that must not be rewritten.
var rehostSkipTables = map[string]bool{"audit_logs": true, "_prisma_migrations": true}

type rehostCol struct {
	table, column, dataType, udt string
	rows                         int
}

func (c rehostCol) name() string { return c.table + "." + c.column }

// updateSQL is the statement that rewrites one column. Identifiers come from the
// catalogue and are quoted; the hosts were validated as plain hostnames.
func (c rehostCol) updateSQL(oldHost, newHost string) string {
	q := func(s string) string { return `"` + strings.ReplaceAll(s, `"`, `""`) + `"` }
	col, expr := q(c.column), ""
	switch {
	case c.dataType == "json" || c.dataType == "jsonb":
		expr = fmt.Sprintf("replace(%s::text, '%s', '%s')::%s", col, oldHost, newHost, c.dataType)
	case c.dataType == "ARRAY":
		expr = fmt.Sprintf("replace(%s::text, '%s', '%s')::%s[]", col, oldHost, newHost, strings.TrimPrefix(c.udt, "_"))
	default:
		expr = fmt.Sprintf("replace(%s, '%s', '%s')", col, oldHost, newHost)
	}
	return fmt.Sprintf("update public.%s set %s = %s where %s::text like '%%%s%%';", q(c.table), col, expr, col, oldHost)
}

func rehostScanSQL(host string) string {
	return `select c.table_name || '|' || c.column_name || '|' || c.data_type || '|' || coalesce(c.udt_name, '') || '|' ||
 (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I where %I::text like %L', c.table_name, c.column_name, '%` + host + `%'), false, true, '')))[1]::text
 from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
 where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
   and (c.data_type in ('text', 'character varying', 'json', 'jsonb') or (c.data_type = 'ARRAY' and c.udt_name in ('_text', '_varchar')))
 order by 1`
}

func parseRehostScan(out string) ([]rehostCol, error) {
	var cols []rehostCol
	for _, line := range strings.Split(out, "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		p := strings.Split(line, "|")
		if len(p) != 5 {
			return nil, fmt.Errorf("unexpected line from the server: %s", clip(line, 80))
		}
		n, err := strconv.Atoi(p[4])
		if err != nil {
			return nil, fmt.Errorf("unexpected count for %s.%s", p[0], p[1])
		}
		if n > 0 {
			cols = append(cols, rehostCol{table: p[0], column: p[1], dataType: p[2], udt: p[3], rows: n})
		}
	}
	sort.Slice(cols, func(i, j int) bool { return cols[i].name() < cols[j].name() })
	return cols, nil
}

// rehostRefusal says why these arguments must not run, or "" when they may.
func rehostRefusal(oldHost, newHost string, tgt *dbEnd) string {
	switch {
	case !hostnameRE.MatchString(oldHost) || !hostnameRE.MatchString(newHost):
		return "--old-host and --new-host are bare hostnames (storage.example.org): no https://, no path, lower case"
	case oldHost == newHost:
		return "--old-host and --new-host are the same"
	}
	// The old storage host is <project>.<platform>; the old database's address or user carries the same project name.
	if project := strings.SplitN(oldHost, ".", 2)[0]; len(project) >= 8 &&
		(strings.Contains(strings.ToLower(tgt.host), project) || strings.Contains(strings.ToLower(tgt.user), project)) {
		return "the --to file names the OLD platform's database (" + tgt.display + "); this command only ever changes the new one"
	}
	return ""
}

func summariseRehost(cols []rehostCol, skipped bool) (string, int) {
	var parts []string
	total := 0
	for _, c := range cols {
		if rehostSkipTables[c.table] != skipped {
			continue
		}
		parts = append(parts, fmt.Sprintf("%s (%d)", c.name(), c.rows))
		total += c.rows
	}
	return strings.Join(parts, ", "), total
}

func runDBRehost(rep *Report, opt rehostOptions) {
	env, err := parseEnvFile(opt.ToFile)
	if err != nil {
		rep.fail("rehost.target", "Read the --to file", err.Error(), "")
		return
	}
	raw, has := env.get("DIRECT_URL")
	if !has {
		raw, _ = env.get("DATABASE_URL")
	}
	if opt.toURL != "" {
		raw = opt.toURL
	}
	tgt, err := toLibpq("target", raw, opt.ToCA)
	if err != nil {
		rep.fail("rehost.target", "Target connection", err.Error(), "Put the NEW database's connection string in the file as DIRECT_URL.")
		return
	}
	if why := rehostRefusal(opt.OldHost, opt.NewHost, tgt); why != "" {
		rep.fail("rehost.args", "The request is safe to run", why, "")
		return
	}
	m := &dbMove{opt: opt.dbOptions, rep: rep, tgt: tgt}
	tf := m.connect(tgt)
	if tf == nil {
		return
	}
	rep.info("rehost.target", "Target", m.describe(tgt, tf))

	scan := func(host string) ([]rehostCol, bool) {
		out, err := m.sql(tgt, rehostScanSQL(host))
		if err != nil {
			rep.fail("rehost.scan", "Search every text and JSON column", err.Error(), "")
			return nil, false
		}
		cols, err := parseRehostScan(out)
		if err != nil {
			rep.fail("rehost.scan", "Search every text and JSON column", err.Error(), "")
			return nil, false
		}
		return cols, true
	}
	cols, ok := scan(opt.OldHost)
	if !ok {
		return
	}
	todo, rows := summariseRehost(cols, false)
	history, historyRows := summariseRehost(cols, true)
	if historyRows > 0 {
		rep.info("rehost.history", "Left as written: the audit log", fmt.Sprintf("%d rows in %s name the old host. The audit log is append-only and records the address at the time; it is not rewritten.", historyRows, history))
	}
	if rows == 0 {
		rep.pass("rehost.none", "No stored address names "+opt.OldHost, "nothing to rewrite outside the audit log")
		return
	}
	if !opt.Apply {
		rep.warn("rehost.plan", fmt.Sprintf("%d stored values name %s", rows, opt.OldHost), todo,
			"Nothing was changed. Copy the files to the new storage first, then run this again with --apply to rewrite them to "+opt.NewHost+".")
		return
	}
	var script strings.Builder
	script.WriteString("begin;\n")
	n := 0
	for _, c := range cols {
		if rehostSkipTables[c.table] {
			continue
		}
		script.WriteString(c.updateSQL(opt.OldHost, opt.NewHost) + "\n")
		n++
	}
	script.WriteString("commit;\n")
	if _, err := m.sql(tgt, script.String()); err != nil {
		rep.fail("rehost.apply", "Rewrite the stored addresses", err.Error(), "The transaction was rolled back: nothing changed. Fix the cause and run it again.")
		return
	}
	rep.pass("rehost.apply", "Rewrite the stored addresses", fmt.Sprintf("%d values in %d columns now name %s (one transaction): %s", rows, n, opt.NewHost, todo))
	after, ok := scan(opt.OldHost)
	if !ok {
		return
	}
	if left, leftRows := summariseRehost(after, false); leftRows > 0 {
		rep.fail("rehost.left", "No stored address still names the old host", fmt.Sprintf("%d remain: %s", leftRows, left),
			"A column type this command does not rewrite. Change these by hand before the old storage is switched off.")
		return
	}
	rep.pass("rehost.left", "No stored address still names the old host", "searched every text, JSON and text-array column again")
	if now, ok := scan(opt.NewHost); ok {
		_, got := summariseRehost(now, false)
		rep.info("rehost.now", "Stored values that name "+opt.NewHost, strconv.Itoa(got))
	}
}
