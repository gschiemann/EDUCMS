package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strings"
	"time"
)

// Status is the outcome of one check. The order is the order of severity, so the
// worst status in a report decides the exit code.
type Status int

const (
	Pass Status = iota
	Info
	Skip
	Warn
	Fail
)

func (s Status) String() string {
	switch s {
	case Pass:
		return "PASS"
	case Info:
		return "INFO"
	case Skip:
		return "SKIP"
	case Warn:
		return "WARN"
	default:
		return "FAIL"
	}
}

func (s Status) MarshalJSON() ([]byte, error) { return json.Marshal(s.String()) }

// Result is one line of evidence. Detail says what was observed; Fix says what to
// do about it. Neither may ever contain a secret value — callers pass names,
// lengths and comparisons, never contents.
type Result struct {
	ID     string `json:"id"`
	Status Status `json:"status"`
	Title  string `json:"title"`
	Detail string `json:"detail,omitempty"`
	Fix    string `json:"fix,omitempty"`
}

type Report struct {
	Tool     string    `json:"tool"`
	Version  string    `json:"version"`
	Command  string    `json:"command"`
	Target   string    `json:"target,omitempty"`
	Started  time.Time `json:"started"`
	Finished time.Time `json:"finished"`
	Results  []Result  `json:"results"`

	live io.Writer // when set, each result is printed as it is added
}

func newReport(command, target string) *Report {
	return &Report{Tool: "venueos-handover", Version: versionString(), Command: command,
		Target: target, Started: time.Now().UTC(), live: os.Stdout}
}

func (r *Report) add(id string, st Status, title, detail, fix string) {
	res := Result{ID: id, Status: st, Title: title, Detail: detail, Fix: fix}
	r.Results = append(r.Results, res)
	if r.live != nil {
		printResult(r.live, res)
	}
}

func (r *Report) pass(id, title, detail string)      { r.add(id, Pass, title, detail, "") }
func (r *Report) info(id, title, detail string)      { r.add(id, Info, title, detail, "") }
func (r *Report) skip(id, title, detail string)      { r.add(id, Skip, title, detail, "") }
func (r *Report) warn(id, title, detail, fix string) { r.add(id, Warn, title, detail, fix) }
func (r *Report) fail(id, title, detail, fix string) { r.add(id, Fail, title, detail, fix) }

func (r *Report) count(st Status) int {
	n := 0
	for _, x := range r.Results {
		if x.Status == st {
			n++
		}
	}
	return n
}

// exitCode: 0 when nothing failed, 1 when any check failed. Warnings do not fail
// the run — they are things a person must read, not things a machine can judge.
func (r *Report) exitCode() int {
	if r.count(Fail) > 0 {
		return 1
	}
	return 0
}

func printResult(w io.Writer, x Result) {
	tag := "[" + x.Status.String() + "]"
	fmt.Fprintf(w, "  %s %s\n", paint(x.Status, tag), x.Title)
	if x.Detail != "" {
		for _, line := range wrap(x.Detail, 92) {
			fmt.Fprintf(w, "         %s\n", line)
		}
	}
	if x.Fix != "" {
		for i, line := range wrap(x.Fix, 88) {
			prefix := "         -> "
			if i > 0 {
				prefix = "            "
			}
			fmt.Fprintf(w, "%s%s\n", prefix, line)
		}
	}
}

func (r *Report) summary(w io.Writer) {
	r.Finished = time.Now().UTC()
	fmt.Fprintf(w, "\n  %d passed, %d warnings, %d failed, %d informational, %d skipped\n",
		r.count(Pass), r.count(Warn), r.count(Fail), r.count(Info), r.count(Skip))
	switch {
	case r.count(Fail) > 0:
		fmt.Fprintln(w, "  "+paint(Fail, "NOT READY")+" - resolve every [FAIL] line above, then run this again.")
	case r.count(Warn) > 0:
		fmt.Fprintln(w, "  "+paint(Warn, "READ THE WARNINGS")+" - nothing failed, but each [WARN] needs a person's decision.")
	default:
		fmt.Fprintln(w, "  "+paint(Pass, "ALL CHECKS PASSED"))
	}
}

// writeFile saves the report as JSON (.json) or Markdown (anything else).
func (r *Report) writeFile(path string) error {
	if r.Finished.IsZero() {
		r.Finished = time.Now().UTC()
	}
	var data []byte
	if strings.HasSuffix(strings.ToLower(path), ".json") {
		b, err := json.MarshalIndent(r, "", "  ")
		if err != nil {
			return err
		}
		data = append(b, '\n')
	} else {
		var sb strings.Builder
		fmt.Fprintf(&sb, "# VenueOS handover kit - %s\n\n", r.Command)
		if r.Target != "" {
			fmt.Fprintf(&sb, "- Target: `%s`\n", r.Target)
		}
		fmt.Fprintf(&sb, "- Run: %s (kit %s)\n", r.Started.Format(time.RFC3339), r.Version)
		fmt.Fprintf(&sb, "- Result: %d passed, %d warnings, %d failed\n\n", r.count(Pass), r.count(Warn), r.count(Fail))
		sb.WriteString("| Result | Check | Observed | Action |\n|---|---|---|---|\n")
		esc := func(s string) string { return strings.ReplaceAll(strings.ReplaceAll(s, "|", "\\|"), "\n", " ") }
		for _, x := range r.Results {
			fmt.Fprintf(&sb, "| %s | %s | %s | %s |\n", x.Status, esc(x.Title), esc(x.Detail), esc(x.Fix))
		}
		data = []byte(sb.String())
	}
	return os.WriteFile(path, data, 0o644)
}

// ---------------------------------------------------------------------------
// Console helpers
// ---------------------------------------------------------------------------

var colorEnabled = false

func paint(st Status, s string) string {
	if !colorEnabled {
		return s
	}
	code := "0"
	switch st {
	case Pass:
		code = "32"
	case Warn:
		code = "33"
	case Fail:
		code = "31"
	case Info, Skip:
		code = "36"
	}
	return "\x1b[" + code + "m" + s + "\x1b[0m"
}

func bold(s string) string {
	if !colorEnabled {
		return s
	}
	return "\x1b[1m" + s + "\x1b[0m"
}

func heading(s string) {
	fmt.Println()
	fmt.Println(bold(s))
	fmt.Println(strings.Repeat("-", len(s)))
}

// wrap breaks text at spaces so no line exceeds width (long words stay whole).
func wrap(s string, width int) []string {
	var out []string
	for _, para := range strings.Split(s, "\n") {
		words := strings.Fields(para)
		if len(words) == 0 {
			out = append(out, "")
			continue
		}
		line := words[0]
		for _, w := range words[1:] {
			if len(line)+1+len(w) > width {
				out = append(out, line)
				line = w
			} else {
				line += " " + w
			}
		}
		out = append(out, line)
	}
	return out
}
