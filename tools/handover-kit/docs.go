package main

import (
	"encoding/json"
	"fmt"
	"html"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// The handover pack: the repository's own documents, embedded at build time and
// written out as a small offline website plus the original Markdown.

type docEntry struct {
	File   string `json:"file"`   // name inside data/docs
	Title  string `json:"title"`  // navigation label
	Source string `json:"source"` // path in the repository
	Note   string `json:"note"`   // one line: why it is in the pack
}

type docIndex struct {
	Commit string     `json:"commit"`
	Built  string     `json:"built"`
	Docs   []docEntry `json:"docs"`
}

func loadDocIndex() (*docIndex, error) {
	raw, err := dataFS.ReadFile("data/docs/index.json")
	if err != nil {
		return nil, fmt.Errorf("this build carries no documents (a development build). Build the kit with: node tools/handover-kit/build.cjs")
	}
	var idx docIndex
	if err := json.Unmarshal(raw, &idx); err != nil {
		return nil, err
	}
	return &idx, nil
}

func pageName(i int, d docEntry) string {
	if i == 0 {
		return "index.html"
	}
	return strings.TrimSuffix(strings.ToLower(d.File), ".md") + ".html"
}

func writeDocs(outDir string) (string, int, error) {
	idx, err := loadDocIndex()
	if err != nil {
		return "", 0, err
	}
	if err := os.MkdirAll(filepath.Join(outDir, "markdown"), 0o755); err != nil {
		return "", 0, err
	}
	for i, d := range idx.Docs {
		raw, err := dataFS.ReadFile("data/docs/" + d.File)
		if err != nil {
			return "", 0, fmt.Errorf("document %s is listed but missing from this build", d.File)
		}
		if err := os.WriteFile(filepath.Join(outDir, "markdown", d.File), raw, 0o644); err != nil {
			return "", 0, err
		}
		body, toc := renderMarkdown(string(raw), "")
		page := buildPage(idx, i, body, toc)
		if err := os.WriteFile(filepath.Join(outDir, pageName(i, d)), []byte(page), 0o644); err != nil {
			return "", 0, err
		}
	}
	return filepath.Join(outDir, "index.html"), len(idx.Docs), nil
}

func buildPage(idx *docIndex, current int, body string, toc []tocEntry) string {
	d := idx.Docs[current]
	var nav strings.Builder
	nav.WriteString(`<div class="brand">VenueOS<span>handover pack</span></div>`)
	nav.WriteString(`<ol class="docs">`)
	for i, e := range idx.Docs {
		cls := ""
		if i == current {
			cls = ` class="on"`
		}
		fmt.Fprintf(&nav, `<li%s><a href="%s">%s</a>`, cls, pageName(i, e), html.EscapeString(e.Title))
		if i == current {
			nav.WriteString(`<ul class="toc">`)
			for _, t := range toc {
				if t.Level == 2 {
					fmt.Fprintf(&nav, `<li><a href="#%s">%s</a></li>`, t.ID, html.EscapeString(t.Text))
				}
			}
			nav.WriteString(`</ul>`)
		}
		nav.WriteString(`</li>`)
	}
	nav.WriteString(`</ol>`)
	fmt.Fprintf(&nav, `<p class="meta">From <code>%s</code><br>commit <code>%s</code><br>packed %s</p>`,
		html.EscapeString(d.Source), html.EscapeString(shortSHA(idx.Commit)), html.EscapeString(idx.Built))

	return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>` + html.EscapeString(d.Title) + ` - VenueOS handover pack</title>
<style>` + pageCSS + `</style></head>
<body><nav>` + nav.String() + `</nav>
<main><p class="crumb">` + html.EscapeString(d.Note) + `</p>
` + body + `
</main></body></html>
`
}

const pageCSS = `
:root{--bg:#fbfaf7;--panel:#f1efe9;--ink:#1d2327;--muted:#5d666d;--line:#dcd8ce;--accent:#0b5c6b;--code:#ece9e1;--warn:#8a4b00}
@media (prefers-color-scheme:dark){:root{--bg:#14181b;--panel:#1b2125;--ink:#e6e3dc;--muted:#9aa3a9;--line:#2d363c;--accent:#6fc3d1;--code:#232b30;--warn:#e0a458}}
*{box-sizing:border-box}
html{scroll-padding-top:1rem}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.62 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;display:grid;grid-template-columns:19rem minmax(0,1fr)}
nav{position:sticky;top:0;align-self:start;height:100vh;overflow-y:auto;background:var(--panel);border-right:1px solid var(--line);padding:1.5rem 1.1rem 2rem;font-size:.9rem}
nav .brand{font-weight:700;font-size:1.15rem;letter-spacing:.01em;margin-bottom:1.2rem}
nav .brand span{display:block;font-weight:500;font-size:.72rem;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
nav ol.docs{list-style:none;margin:0;padding:0;counter-reset:d}
nav ol.docs>li{counter-increment:d;margin:.15rem 0}
nav ol.docs>li>a{display:block;padding:.34rem .5rem;border-radius:.35rem;color:var(--ink);text-decoration:none}
nav ol.docs>li>a:before{content:counter(d) ". ";color:var(--muted);font-variant-numeric:tabular-nums}
nav ol.docs>li.on>a{background:var(--accent);color:var(--bg);font-weight:600}
nav ol.docs>li.on>a:before{color:inherit;opacity:.75}
nav ul.toc{list-style:none;margin:.3rem 0 .7rem .55rem;padding:0 0 0 .7rem;border-left:2px solid var(--line)}
nav ul.toc a{display:block;padding:.16rem 0;color:var(--muted);text-decoration:none;font-size:.84rem;line-height:1.35}
nav a:hover{color:var(--accent)}
nav ol.docs>li.on>a:hover{color:var(--bg)}
nav .meta{margin-top:1.6rem;color:var(--muted);font-size:.75rem;line-height:1.5}
main{padding:2.2rem 3rem 5rem;max-width:62rem;min-width:0}
.crumb{color:var(--muted);font-size:.85rem;margin:0 0 .4rem;letter-spacing:.02em}
h1{font-size:2rem;line-height:1.2;margin:.2rem 0 1.1rem;letter-spacing:-.01em;text-wrap:balance}
h2{font-size:1.36rem;margin:2.6rem 0 .7rem;padding-top:1.1rem;border-top:1px solid var(--line);text-wrap:balance}
h3{font-size:1.08rem;margin:1.8rem 0 .45rem}
h4{font-size:.96rem;margin:1.3rem 0 .3rem;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
p,li{max-width:46rem}
a{color:var(--accent)}
code{font:.86em/1.4 ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",Menlo,monospace;background:var(--code);padding:.08em .34em;border-radius:.25rem;overflow-wrap:anywhere}
pre{background:var(--code);padding:.9rem 1.1rem;border-radius:.45rem;overflow-x:auto;max-width:100%}
pre code{background:none;padding:0;font-size:.84rem;overflow-wrap:normal}
blockquote{margin:1.1rem 0;padding:.6rem 1.1rem;border-left:4px solid var(--warn);background:var(--panel);border-radius:0 .4rem .4rem 0}
blockquote p{margin:.3rem 0}
hr{border:0;border-top:1px solid var(--line);margin:2.2rem 0}
hr+h2{border-top:0;padding-top:0;margin-top:0}
.tw{overflow-x:auto;margin:1rem 0;max-width:100%}
table{border-collapse:collapse;font-size:.9rem;min-width:60%}
th,td{border:1px solid var(--line);padding:.42rem .65rem;text-align:left;vertical-align:top}
th{background:var(--panel);font-weight:600;white-space:nowrap}
td{font-variant-numeric:tabular-nums}
ul,ol{padding-left:1.35rem}
li{margin:.22rem 0}
.box{display:inline-block;width:.95em;height:.95em;border:1.5px solid var(--muted);border-radius:.18em;margin-right:.5em;vertical-align:-.12em}
@media (max-width:860px){body{display:block}nav{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line)}nav ul.toc{display:none}main{padding:1.4rem 1.1rem 4rem}}
@media print{body{display:block;background:#fff;color:#000;font-size:11pt}nav{display:none}main{padding:0;max-width:none}h2{break-after:avoid}table,pre,blockquote{break-inside:avoid}a{color:inherit;text-decoration:none}}
`

func openInBrowser(path string) error {
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", abs)
	case "darwin":
		cmd = exec.Command("open", abs)
	default:
		cmd = exec.Command("xdg-open", abs)
	}
	return cmd.Start()
}
