// venueos-handover — the VenueOS infrastructure handover kit.
//
// One file, nothing to install. It carries the handover documents, and it
// checks the three things a move gets wrong: the environment (a secret that
// was regenerated instead of carried over), the host (a proxy that drops
// WebSocket upgrades, a missing route out), and the result (is the new
// deployment really the same build, answering the same way).
//
// It never asks for, stores or prints a secret value, never signs in, and
// never touches an emergency route. See docs/INFRASTRUCTURE-HANDOVER.md.
package main

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Set by build.cjs through -ldflags.
var (
	version   = "dev"
	commit    = "unknown"
	buildDate = "unknown"
)

func versionString() string { return version + " (" + shortSHA(commit) + ", " + buildDate + ")" }

const usage = `VenueOS handover kit

Usage:  venueos-handover <command> [options]
        (run with no command for a menu)

  docs       Write the handover documents to a folder and open them
               --out DIR        default: VenueOS-Handover-Pack
               --no-open        do not open a browser

  preflight  Check this machine as a host for the API container
               --port N         port to test for the rehearsal (default 18080)
               --no-egress      skip the outbound reachability checks
               --report FILE    also save the result (.json or .md)

  env template   Write a starting environment file for the API on a new host
               --mode migrate|fresh   migrate: serves the EXISTING data (default)
                                      fresh:   an empty database, new secrets
               --api-url URL    the API's public address on the new host
               --web-url URL    the web app's public address
               --out FILE       default: venueos-api.env
               --force          overwrite an existing file

  env check FILE     Judge an environment file before it is used
               --api-url URL  --web-url URL  --report FILE

  env compare OLD NEW   Prove nothing was lost or regenerated between the
                        current platform's variables and the new file.
                        Prints names and same/different - never a value.

  verify     Black-box check of a running deployment (GET and OPTIONS only)
               --api URL        the API's address, e.g. https://api.example.org
               --web URL        the web app's address (adds the web checks)
               --baseline URL   the API being left, to compare builds
               --expect-commit SHA
               --timeout SECONDS   default 15
               --report FILE

  rehearse   Boot an API image on this machine as production does, against an
             empty throwaway PostgreSQL and Redis, check it, and remove it
               --image REF          the API image (required)
               --postgres-image REF default postgres:17-alpine
               --redis-image REF    default redis:8-alpine
               --port N             default 18080
               --keep               leave it running afterwards
               --cleanup            remove anything a previous run left behind
               --report FILE

             --move               the whole move, end to end: pair a screen, copy the
                                  database to a second server, and prove the screen
                                  is still paired (and show the two ways it breaks)

  db copy    Copy the database to a new, EMPTY PostgreSQL server and prove the
             copy is complete. The source is only read. Needs Docker.
               --from OLD.env       file holding the current DIRECT_URL
               --to NEW.env         file holding the new server's DIRECT_URL
               --from-ca FILE  --to-ca FILE   verify the servers' certificates
               --source-live        a practice copy while the API is still running
                                    (differences are warnings, not failures)
               --counts-only        compare row counts, skip the row fingerprints
               --pg-image REF       default postgres:17-alpine
               --keep-dump  --work DIR  --report FILE

  db compare Prove a target matches a source. Changes nothing on either.
               --from OLD.env  --to NEW.env   (same options as db copy)

  db rehost  After the files are on the new storage: rewrite the storage host
             in every stored address on the NEW database. Lists what it would
             change and changes nothing unless --apply is given; then it is one
             transaction. The audit log is never rewritten.
               --to NEW.env         file holding the new server's DIRECT_URL
               --old-host HOST      the storage host stored today
               --new-host HOST      the storage host that replaces it
               --apply  --to-ca FILE  --pg-image REF  --report FILE

  version    Print the kit's version and the commit it was built from

Exit code: 0 when no check failed, 1 when one did, 2 for a usage error.
`

// parseArgs splits flags from positionals. Flags may appear anywhere, as
// --name value or --name=value; names in boolFlags take no value.
func parseArgs(args []string, boolFlags ...string) (map[string]string, []string, error) {
	isBool := map[string]bool{}
	for _, b := range boolFlags {
		isBool[b] = true
	}
	flags := map[string]string{}
	var pos []string
	for i := 0; i < len(args); i++ {
		a := args[i]
		if !strings.HasPrefix(a, "-") || a == "-" {
			pos = append(pos, a)
			continue
		}
		name := strings.TrimLeft(a, "-")
		if eq := strings.IndexByte(name, '='); eq >= 0 {
			flags[name[:eq]] = name[eq+1:]
			continue
		}
		if isBool[name] {
			flags[name] = "true"
			continue
		}
		if i+1 >= len(args) {
			return nil, nil, fmt.Errorf("option --%s needs a value", name)
		}
		i++
		flags[name] = args[i]
	}
	return flags, pos, nil
}

func allowed(flags map[string]string, names ...string) error {
	ok := map[string]bool{}
	for _, n := range names {
		ok[n] = true
	}
	for k := range flags {
		if !ok[k] {
			return fmt.Errorf("unknown option --%s", k)
		}
	}
	return nil
}

func main() {
	colorEnabled = setupConsole()
	if len(os.Args) < 2 {
		os.Exit(menu())
	}
	os.Exit(run(os.Args[1:]))
}

func usageError(err error) int {
	fmt.Fprintln(os.Stderr, "error: "+err.Error())
	fmt.Fprintln(os.Stderr, "run 'venueos-handover help' for the options")
	return 2
}

func finish(rep *Report, reportPath string) int {
	rep.summary(os.Stdout)
	if reportPath != "" {
		if err := rep.writeFile(reportPath); err != nil {
			fmt.Fprintln(os.Stderr, "could not save the report: "+err.Error())
		} else {
			fmt.Println("  report saved to " + reportPath)
		}
	}
	return rep.exitCode()
}

func run(args []string) int {
	cmd := args[0]
	rest := args[1:]
	switch cmd {
	case "help", "-h", "--help", "/?":
		fmt.Print(usage)
		return 0
	case "version", "--version", "-v":
		fmt.Println("venueos-handover " + versionString())
		if s := loadSchema(); s != nil {
			fmt.Printf("environment schema: %d variables, from %s at %s\n", len(s.Vars), s.GeneratedFrom, shortSHA(s.Commit))
		}
		if idx, err := loadDocIndex(); err == nil {
			fmt.Printf("documents: %d, from commit %s\n", len(idx.Docs), shortSHA(idx.Commit))
		}
		return 0
	case "docs":
		return cmdDocs(rest)
	case "preflight":
		return cmdPreflight(rest)
	case "env":
		return cmdEnv(rest)
	case "verify":
		return cmdVerify(rest)
	case "rehearse":
		return cmdRehearse(rest)
	case "db":
		return cmdDB(rest)
	}
	return usageError(fmt.Errorf("unknown command %q", cmd))
}

func cmdDocs(args []string) int {
	flags, pos, err := parseArgs(args, "no-open")
	if err == nil {
		err = allowed(flags, "out", "no-open")
	}
	if err != nil || len(pos) > 0 {
		return usageError(orErr(err, "docs takes no arguments"))
	}
	out := flags["out"]
	if out == "" {
		out = "VenueOS-Handover-Pack"
	}
	index, n, err := writeDocs(out)
	if err != nil {
		fmt.Fprintln(os.Stderr, "error: "+err.Error())
		return 1
	}
	abs, _ := filepath.Abs(index)
	fmt.Printf("Wrote %d documents to %s\n", n, filepath.Dir(abs))
	fmt.Println("Start with: " + abs)
	if flags["no-open"] == "" {
		if err := openInBrowser(index); err != nil {
			fmt.Println("(could not open a browser here - open the file above yourself)")
		}
	}
	return 0
}

func cmdPreflight(args []string) int {
	flags, pos, err := parseArgs(args, "no-egress")
	if err == nil {
		err = allowed(flags, "port", "no-egress", "report", "timeout")
	}
	if err != nil || len(pos) > 0 {
		return usageError(orErr(err, "preflight takes no arguments"))
	}
	cat, err := loadCatalogue()
	if err != nil {
		fmt.Fprintln(os.Stderr, "error: "+err.Error())
		return 1
	}
	port := atoiOr(flags["port"], 18080)
	heading("Preflight - is this machine ready to host or rehearse the API?")
	rep := newReport("preflight", "")
	runPreflight(rep, cat, preflightOptions{Port: port, SkipEgress: flags["no-egress"] != "", Timeout: time.Duration(atoiOr(flags["timeout"], 10)) * time.Second})
	return finish(rep, flags["report"])
}

func cmdEnv(args []string) int {
	if len(args) == 0 {
		return usageError(fmt.Errorf("env needs a sub-command: template, check or compare"))
	}
	cat, err := loadCatalogue()
	if err != nil {
		fmt.Fprintln(os.Stderr, "error: "+err.Error())
		return 1
	}
	schema := loadSchema()
	switch args[0] {
	case "template":
		flags, pos, err := parseArgs(args[1:], "force")
		if err == nil {
			err = allowed(flags, "mode", "api-url", "web-url", "out", "force")
		}
		if err != nil || len(pos) > 0 {
			return usageError(orErr(err, "env template takes options only"))
		}
		mode := flags["mode"]
		if mode == "" {
			mode = "migrate"
		}
		out := flags["out"]
		if out == "" {
			out = "venueos-api.env"
		}
		if err := writeEnvTemplate(cat, out, mode, flags["api-url"], flags["web-url"], flags["force"] != ""); err != nil {
			return usageError(err)
		}
		fmt.Printf("Wrote %s (%s mode). It holds secrets or will: keep it out of version control, chat and email.\n", out, mode)
		if mode == "migrate" {
			fmt.Println("Next: replace every <<...>> marker, then run:  venueos-handover env check " + out)
		} else {
			fmt.Println("Secrets were generated on this machine for an EMPTY database. Fill in the <<...>> addresses, then run:  venueos-handover env check " + out)
		}
		return 0
	case "check":
		flags, pos, err := parseArgs(args[1:])
		if err == nil {
			err = allowed(flags, "api-url", "web-url", "report")
		}
		if err != nil || len(pos) != 1 {
			return usageError(orErr(err, "env check needs exactly one file"))
		}
		env, err := parseEnvFile(pos[0])
		if err != nil {
			fmt.Fprintln(os.Stderr, "error: "+err.Error())
			return 1
		}
		heading(fmt.Sprintf("Environment check - %s (%d variables; values are never shown)", filepath.Base(pos[0]), len(env.Order)))
		rep := newReport("env check", filepath.Base(pos[0]))
		checkEnv(rep, cat, schema, env, envCheckOptions{APIURL: flags["api-url"], WebURL: flags["web-url"]})
		return finish(rep, flags["report"])
	case "compare":
		flags, pos, err := parseArgs(args[1:])
		if err == nil {
			err = allowed(flags, "report")
		}
		if err != nil || len(pos) != 2 {
			return usageError(orErr(err, "env compare needs two files: the current platform's variables, then the new file"))
		}
		oldEnv, err := parseEnvFile(pos[0])
		if err != nil {
			fmt.Fprintln(os.Stderr, "error: "+err.Error())
			return 1
		}
		newEnv, err := parseEnvFile(pos[1])
		if err != nil {
			fmt.Fprintln(os.Stderr, "error: "+err.Error())
			return 1
		}
		heading(fmt.Sprintf("Environment comparison - current (%d variables) against new (%d); values are never shown", len(oldEnv.Order), len(newEnv.Order)))
		rep := newReport("env compare", "")
		compareEnv(rep, cat, oldEnv, newEnv)
		return finish(rep, flags["report"])
	}
	return usageError(fmt.Errorf("unknown env sub-command %q", args[0]))
}

func cmdVerify(args []string) int {
	flags, pos, err := parseArgs(args, "insecure")
	if err == nil {
		err = allowed(flags, "api", "web", "baseline", "expect-commit", "timeout", "report", "insecure", "cors-origin")
	}
	if err != nil || len(pos) > 0 {
		return usageError(orErr(err, "verify takes options only"))
	}
	if flags["api"] == "" {
		return usageError(fmt.Errorf("verify needs --api URL"))
	}
	opt := verifyOptions{ExpectCommit: flags["expect-commit"], Insecure: flags["insecure"] != "",
		Timeout: time.Duration(atoiOr(flags["timeout"], 15)) * time.Second, CORSOrigin: flags["cors-origin"]}
	if opt.API, err = normalizeRoot(flags["api"]); err != nil {
		return usageError(fmt.Errorf("--api: %v", err))
	}
	if flags["web"] != "" {
		if opt.Web, err = normalizeRoot(flags["web"]); err != nil {
			return usageError(fmt.Errorf("--web: %v", err))
		}
	}
	if flags["baseline"] != "" {
		if opt.Baseline, err = normalizeRoot(flags["baseline"]); err != nil {
			return usageError(fmt.Errorf("--baseline: %v", err))
		}
	}
	heading("Verify - " + opt.API)
	rep := newReport("verify", opt.API)
	runVerify(rep, opt)
	return finish(rep, flags["report"])
}

func cmdRehearse(args []string) int {
	flags, pos, err := parseArgs(args, "keep", "cleanup", "move")
	if err == nil {
		err = allowed(flags, "image", "postgres-image", "redis-image", "port", "keep", "cleanup", "report", "boot-timeout", "move")
	}
	if err != nil || len(pos) > 0 {
		return usageError(orErr(err, "rehearse takes options only"))
	}
	if flags["cleanup"] != "" {
		n, err := cleanupAllRehearsals()
		if err != nil {
			fmt.Fprintln(os.Stderr, "error: "+err.Error())
			return 1
		}
		fmt.Printf("Removed %d rehearsal container(s).\n", n)
		return 0
	}
	if flags["image"] == "" {
		return usageError(fmt.Errorf("rehearse needs --image REF (build one from the repository:  docker build -t venueos-api .)"))
	}
	opt := rehearseOptions{Image: flags["image"], PostgresImage: orDefault(flags["postgres-image"], "postgres:17-alpine"),
		RedisImage: orDefault(flags["redis-image"], "redis:8-alpine"), Keep: flags["keep"] != "",
		BootTimeout: time.Duration(atoiOr(flags["boot-timeout"], 480)) * time.Second}
	opt.Port = atoiOr(flags["port"], 0)
	if opt.Port == 0 {
		opt.Port = freePort(18080)
	}
	if flags["move"] != "" {
		heading("Move rehearsal - pair a screen, move the database to a second server, and see whether the screen is still paired")
		rep := newReport("rehearse --move", opt.Image)
		runMoveRehearsal(rep, opt)
		return finish(rep, flags["report"])
	}
	heading("Rehearsal - boot " + opt.Image + " as production, on this machine, against an empty database")
	rep := newReport("rehearse", opt.Image)
	runRehearse(rep, opt)
	return finish(rep, flags["report"])
}

func cmdDB(args []string) int {
	if len(args) > 0 && args[0] == "rehost" {
		flags, pos, err := parseArgs(args[1:], "apply")
		if err == nil {
			err = allowed(flags, "to", "to-ca", "old-host", "new-host", "apply", "pg-image", "docker-network", "report")
		}
		if err != nil || len(pos) > 0 || flags["to"] == "" || flags["old-host"] == "" || flags["new-host"] == "" {
			return usageError(orErr(err, "db rehost needs --to NEW.env --old-host HOST --new-host HOST (and --apply to change anything)"))
		}
		opt := rehostOptions{dbOptions: dbOptions{ToFile: flags["to"], ToCA: flags["to-ca"], PGImage: orDefault(flags["pg-image"], "postgres:17-alpine"),
			Network: flags["docker-network"]}, OldHost: flags["old-host"], NewHost: flags["new-host"], Apply: flags["apply"] != ""}
		mode := "a dry run: nothing will be changed"
		if opt.Apply {
			mode = "APPLYING to " + filepath.Base(flags["to"])
		}
		heading("Storage addresses - " + opt.OldHost + " -> " + opt.NewHost + " (" + mode + ")")
		rep := newReport("db rehost", filepath.Base(flags["to"]))
		runDBRehost(rep, opt)
		return finish(rep, flags["report"])
	}
	if len(args) == 0 || (args[0] != "copy" && args[0] != "compare") {
		return usageError(fmt.Errorf("db needs a sub-command: copy, compare or rehost"))
	}
	flags, pos, err := parseArgs(args[1:], "keep-dump", "source-live", "counts-only")
	if err == nil {
		err = allowed(flags, "from", "to", "from-ca", "to-ca", "pg-image", "docker-network", "work", "keep-dump", "source-live", "counts-only", "report")
	}
	if err != nil || len(pos) > 0 || flags["from"] == "" || flags["to"] == "" {
		return usageError(orErr(err, "db "+args[0]+" needs --from OLD.env and --to NEW.env (files that hold each database's connection string as DIRECT_URL)"))
	}
	opt := dbOptions{FromFile: flags["from"], ToFile: flags["to"], FromCA: flags["from-ca"], ToCA: flags["to-ca"],
		PGImage: orDefault(flags["pg-image"], "postgres:17-alpine"), Network: flags["docker-network"], WorkDir: flags["work"],
		KeepDump: flags["keep-dump"] != "", SourceLive: flags["source-live"] != "", CountsOnly: flags["counts-only"] != ""}
	rep := newReport("db "+args[0], filepath.Base(flags["to"]))
	if args[0] == "copy" {
		heading("Database copy - " + filepath.Base(flags["from"]) + " -> " + filepath.Base(flags["to"]) + " (the source is only read; the target must be empty)")
		runDBCopy(rep, opt)
	} else {
		heading("Database compare - " + filepath.Base(flags["from"]) + " against " + filepath.Base(flags["to"]) + " (both are only read)")
		runDBCompare(rep, opt)
	}
	return finish(rep, flags["report"])
}

// ---------------------------------------------------------------------------
// The menu shown when the program is started with no command (a double-click).
// ---------------------------------------------------------------------------

func menu() int {
	in := bufio.NewReader(os.Stdin)
	ask := func(prompt, def string) string {
		if def != "" {
			fmt.Printf("%s [%s]: ", prompt, def)
		} else {
			fmt.Printf("%s: ", prompt)
		}
		line, err := in.ReadString('\n')
		line = strings.TrimSpace(line)
		if err != nil && line == "" {
			return def
		}
		if line == "" {
			return def
		}
		return strings.Trim(line, `"`)
	}
	cat, _ := loadCatalogue()
	curAPI, curWeb := "", ""
	if cat != nil {
		curAPI, curWeb = cat.Current.API, cat.Current.Web
	}
	for {
		fmt.Println()
		fmt.Println(bold("VenueOS handover kit") + "  " + versionString())
		fmt.Println("Moves the product to new infrastructure without losing a screen, a secret or an alert.")
		fmt.Println()
		fmt.Println("  1  Open the handover documents (start here)")
		fmt.Println("  2  Check this machine (preflight)")
		fmt.Println("  3  Verify a running deployment")
		fmt.Println("  4  Create an environment file for the new host")
		fmt.Println("  5  Check an environment file")
		fmt.Println("  6  Compare the current platform's variables with the new file")
		fmt.Println("  7  Rehearse: boot the API on this machine with Docker")
		fmt.Println("  8  Rehearse the whole move: do paired screens stay paired?")
		fmt.Println("  9  Copy the database to the new server")
		fmt.Println("  Q  Quit")
		fmt.Println()
		choice := strings.ToLower(ask("Choose", ""))
		switch choice {
		case "1":
			run([]string{"docs"})
		case "2":
			run([]string{"preflight"})
		case "3":
			api := ask("API address to verify", curAPI)
			web := ask("Web address (Enter to skip the web checks)", curWeb)
			a := []string{"verify", "--api", api}
			if web != "" {
				a = append(a, "--web", web)
			}
			if api != curAPI && curAPI != "" {
				if strings.HasPrefix(strings.ToLower(ask("Compare its build with the current platform? (y/n)", "y")), "y") {
					a = append(a, "--baseline", curAPI)
				}
			}
			if r := ask("Save a report to (Enter for none)", ""); r != "" {
				a = append(a, "--report", r)
			}
			run(a)
		case "4":
			mode := "migrate"
			fmt.Println("  migrate = the new host will serve the EXISTING database and screens (secrets are copied, never generated)")
			fmt.Println("  fresh   = an EMPTY database, e.g. a staging copy (secrets are generated here)")
			if strings.HasPrefix(strings.ToLower(ask("Mode (migrate/fresh)", "migrate")), "f") {
				mode = "fresh"
			}
			a := []string{"env", "template", "--mode", mode, "--out", ask("File to write", "venueos-api.env")}
			if v := ask("The API's public address on the new host (Enter if not known yet)", ""); v != "" {
				a = append(a, "--api-url", v)
			}
			if v := ask("The web app's public address", curWeb); v != "" {
				a = append(a, "--web-url", v)
			}
			run(a)
		case "5":
			if f := ask("Environment file to check", "venueos-api.env"); f != "" {
				a := []string{"env", "check", f}
				if v := ask("The API's public address on the new host (Enter to skip)", ""); v != "" {
					a = append(a, "--api-url", v)
				}
				if v := ask("The web app's public address", curWeb); v != "" {
					a = append(a, "--web-url", v)
				}
				run(a)
			}
		case "6":
			o := ask("File holding the CURRENT platform's variables", "")
			n := ask("The NEW environment file", "venueos-api.env")
			if o != "" && n != "" {
				run([]string{"env", "compare", o, n})
			}
		case "7":
			img := ask("API image to rehearse (build one with: docker build -t venueos-api .)", "venueos-api")
			run([]string{"rehearse", "--image", img})
		case "8":
			img := ask("API image to rehearse (build one with: docker build -t venueos-api .)", "venueos-api")
			run([]string{"rehearse", "--move", "--image", img})
		case "9":
			fmt.Println("  The current database is only read. The new database must be empty.")
			from := ask("File holding the CURRENT database's connection string (DIRECT_URL=...)", "")
			to := ask("File holding the NEW server's connection string", "venueos-api.env")
			if from != "" && to != "" {
				a := []string{"db", "copy", "--from", from, "--to", to}
				if strings.HasPrefix(strings.ToLower(ask("Is the API still running on the current database (a practice copy)? (y/n)", "n")), "y") {
					a = append(a, "--source-live")
				}
				run(a)
			}
		case "q", "quit", "exit":
			return 0
		case "":
			// Input closed (no console): leave rather than loop forever.
			if _, err := in.Peek(1); err != nil {
				return 0
			}
		default:
			fmt.Println("  Choose 1-9, or Q.")
		}
		fmt.Println()
		ask("Press Enter to return to the menu", "")
	}
}

func atoiOr(s string, def int) int {
	if n, err := strconv.Atoi(strings.TrimSpace(s)); err == nil && n > 0 {
		return n
	}
	return def
}

func orDefault(s, def string) string {
	if s == "" {
		return def
	}
	return s
}

func orErr(err error, msg string) error {
	if err != nil {
		return err
	}
	return fmt.Errorf("%s", msg)
}
