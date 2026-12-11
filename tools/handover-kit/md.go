package main

import (
	"html"
	"regexp"
	"strconv"
	"strings"
)

// A small Markdown renderer for the documents this kit carries: headings,
// paragraphs, fenced code, tables, nested lists, block quotes, rules and the
// usual inline marks. It exists so the kit has no dependency and the documents
// are embedded as the repository's own .md files, not as a second copy in HTML.

type tocEntry struct {
	Level int
	Text  string
	ID    string
}

var (
	reHeading  = regexp.MustCompile(`^(#{1,6})\s+(.*?)\s*#*\s*$`)
	reRule     = regexp.MustCompile(`^\s*(-{3,}|\*{3,}|_{3,})\s*$`)
	reListItem = regexp.MustCompile(`^(\s*)([-*+]|\d+[.)])\s+(.*)$`)
	reTableSep = regexp.MustCompile(`^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$`)
	reCode     = regexp.MustCompile("`([^`]+)`")
	reLink     = regexp.MustCompile(`\[([^\]]+)\]\(([^)\s]+)\)`)
	reBold     = regexp.MustCompile(`\*\*([^*]+)\*\*`)
	reItalic   = regexp.MustCompile(`(^|[\s(>])\*([^*\s][^*]*)\*`)
	reAutoLink = regexp.MustCompile(`(^|[\s(])(https?://[^\s<)]+)`)
	reSlug     = regexp.MustCompile(`[^a-z0-9]+`)
	reTask     = regexp.MustCompile(`^\[( |x|X)\]\s+`)
)

func slugify(s string) string {
	s = reSlug.ReplaceAllString(strings.ToLower(stripInline(s)), "-")
	return strings.Trim(s, "-")
}

func stripInline(s string) string {
	s = reLink.ReplaceAllString(s, "$1")
	s = strings.NewReplacer("`", "", "**", "", "*", "").Replace(s)
	return s
}

// renderInline escapes text and applies inline marks. Code spans are lifted
// out first so nothing inside them is interpreted.
func renderInline(s string) string {
	var spans []string
	s = reCode.ReplaceAllStringFunc(s, func(m string) string {
		spans = append(spans, "<code>"+html.EscapeString(m[1:len(m)-1])+"</code>")
		return "\x00" + strconv.Itoa(len(spans)-1) + "\x00"
	})
	s = html.EscapeString(s)
	s = reLink.ReplaceAllStringFunc(s, func(m string) string {
		p := reLink.FindStringSubmatch(m)
		href := p[2]
		if !strings.HasPrefix(href, "http://") && !strings.HasPrefix(href, "https://") && !strings.HasPrefix(href, "#") && !strings.HasPrefix(href, "mailto:") {
			return p[1] // a repository-relative link has no target inside the pack
		}
		return `<a href="` + href + `">` + p[1] + `</a>`
	})
	s = reBold.ReplaceAllString(s, "<strong>$1</strong>")
	s = reItalic.ReplaceAllString(s, "$1<em>$2</em>")
	s = reAutoLink.ReplaceAllString(s, `$1<a href="$2">$2</a>`)
	for i, sp := range spans {
		s = strings.Replace(s, "\x00"+strconv.Itoa(i)+"\x00", sp, 1)
	}
	return s
}

func splitRow(line string) []string {
	line = strings.TrimSpace(line)
	line = strings.TrimPrefix(line, "|")
	line = strings.TrimSuffix(line, "|")
	var cells []string
	var cur strings.Builder
	inCode := false
	for i := 0; i < len(line); i++ {
		ch := line[i]
		switch {
		case ch == '`':
			inCode = !inCode
			cur.WriteByte(ch)
		case ch == '\\' && i+1 < len(line) && line[i+1] == '|':
			cur.WriteByte('|')
			i++
		case ch == '|' && !inCode:
			cells = append(cells, strings.TrimSpace(cur.String()))
			cur.Reset()
		default:
			cur.WriteByte(ch)
		}
	}
	cells = append(cells, strings.TrimSpace(cur.String()))
	return cells
}

// renderMarkdown converts one document. idPrefix keeps heading anchors unique
// when several documents share a page.
func renderMarkdown(src, idPrefix string) (string, []tocEntry) {
	lines := strings.Split(strings.ReplaceAll(src, "\r\n", "\n"), "\n")
	var out strings.Builder
	var toc []tocEntry
	used := map[string]int{}

	var para []string
	flushPara := func() {
		if len(para) > 0 {
			out.WriteString("<p>" + renderInline(strings.Join(para, " ")) + "</p>\n")
			para = nil
		}
	}
	type listLevel struct {
		indent  int
		ordered bool
	}
	var stack []listLevel
	closeLists := func(toIndent int) {
		for len(stack) > 0 && stack[len(stack)-1].indent > toIndent {
			if stack[len(stack)-1].ordered {
				out.WriteString("</li></ol>\n")
			} else {
				out.WriteString("</li></ul>\n")
			}
			stack = stack[:len(stack)-1]
		}
	}
	closeAllLists := func() { closeLists(-1) }

	for i := 0; i < len(lines); i++ {
		line := lines[i]
		trim := strings.TrimSpace(line)

		// Fenced code.
		if strings.HasPrefix(trim, "```") {
			flushPara()
			closeAllLists()
			var code []string
			for i++; i < len(lines) && !strings.HasPrefix(strings.TrimSpace(lines[i]), "```"); i++ {
				code = append(code, lines[i])
			}
			out.WriteString("<pre><code>" + html.EscapeString(strings.Join(code, "\n")) + "</code></pre>\n")
			continue
		}
		// HTML comments (generator markers) are dropped.
		if strings.HasPrefix(trim, "<!--") {
			for !strings.Contains(lines[i], "-->") && i+1 < len(lines) {
				i++
			}
			continue
		}
		if trim == "" {
			flushPara()
			// A blank line ends a list only when the next non-blank line is not part of it.
			if len(stack) > 0 {
				j := i + 1
				for j < len(lines) && strings.TrimSpace(lines[j]) == "" {
					j++
				}
				if j >= len(lines) || (!reListItem.MatchString(lines[j]) && !strings.HasPrefix(lines[j], "  ")) {
					closeAllLists()
				}
			}
			continue
		}
		if m := reHeading.FindStringSubmatch(line); m != nil {
			flushPara()
			closeAllLists()
			level := len(m[1])
			id := idPrefix + slugify(m[2])
			used[id]++
			if used[id] > 1 {
				id += "-" + strconv.Itoa(used[id])
			}
			toc = append(toc, tocEntry{Level: level, Text: stripInline(m[2]), ID: id})
			tag := "h" + strconv.Itoa(level)
			out.WriteString("<" + tag + ` id="` + id + `">` + renderInline(m[2]) + "</" + tag + ">\n")
			continue
		}
		if reRule.MatchString(line) && len(para) == 0 {
			closeAllLists()
			out.WriteString("<hr>\n")
			continue
		}
		// Tables: a header row followed by a separator row.
		if strings.Contains(line, "|") && i+1 < len(lines) && reTableSep.MatchString(lines[i+1]) && strings.Contains(lines[i+1], "-") {
			flushPara()
			closeAllLists()
			out.WriteString("<div class=\"tw\"><table><thead><tr>")
			for _, c := range splitRow(line) {
				out.WriteString("<th>" + renderInline(c) + "</th>")
			}
			out.WriteString("</tr></thead><tbody>\n")
			for i += 2; i < len(lines) && strings.Contains(lines[i], "|") && strings.TrimSpace(lines[i]) != ""; i++ {
				out.WriteString("<tr>")
				for _, c := range splitRow(lines[i]) {
					out.WriteString("<td>" + renderInline(c) + "</td>")
				}
				out.WriteString("</tr>\n")
			}
			i--
			out.WriteString("</tbody></table></div>\n")
			continue
		}
		if strings.HasPrefix(trim, ">") {
			flushPara()
			closeAllLists()
			var q []string
			for ; i < len(lines) && strings.HasPrefix(strings.TrimSpace(lines[i]), ">"); i++ {
				q = append(q, strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(lines[i]), ">")))
			}
			i--
			out.WriteString("<blockquote><p>" + renderInline(strings.Join(q, " ")) + "</p></blockquote>\n")
			continue
		}
		if m := reListItem.FindStringSubmatch(line); m != nil {
			flushPara()
			indent := len(strings.ReplaceAll(m[1], "\t", "    "))
			ordered := m[2] != "-" && m[2] != "*" && m[2] != "+"
			closeLists(indent)
			// A numbered list that follows a bulleted one at the same depth is a new list.
			if len(stack) > 0 && stack[len(stack)-1].indent == indent && stack[len(stack)-1].ordered != ordered {
				closeLists(indent - 1)
			}
			if len(stack) == 0 || stack[len(stack)-1].indent < indent {
				if ordered {
					out.WriteString("<ol>\n")
				} else {
					out.WriteString("<ul>\n")
				}
				stack = append(stack, listLevel{indent, ordered})
			} else {
				out.WriteString("</li>\n")
			}
			text := m[3]
			box := ""
			if t := reTask.FindString(text); t != "" {
				text = text[len(t):]
				box = `<span class="box"></span>`
			}
			// Continuation lines belong to the item.
			for i+1 < len(lines) && strings.TrimSpace(lines[i+1]) != "" && !reListItem.MatchString(lines[i+1]) &&
				strings.HasPrefix(lines[i+1], " ") && !strings.HasPrefix(strings.TrimSpace(lines[i+1]), "```") {
				i++
				text += " " + strings.TrimSpace(lines[i])
			}
			out.WriteString("<li>" + box + renderInline(text))
			continue
		}
		if len(stack) > 0 && !strings.HasPrefix(line, " ") {
			closeAllLists()
		}
		para = append(para, trim)
	}
	flushPara()
	closeAllLists()
	return out.String(), toc
}
