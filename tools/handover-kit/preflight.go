package main

import (
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"time"
)

// preflight judges the machine it runs on as a host (or a rehearsal host) for
// the API container. It changes nothing: it reads, listens on a port for an
// instant, and makes outbound HEAD requests.

type preflightOptions struct {
	Port       int
	Timeout    time.Duration
	SkipEgress bool
}

func runPreflight(rep *Report, cat *Catalogue, opt preflightOptions) {
	if opt.Timeout <= 0 {
		opt.Timeout = 10 * time.Second
	}
	host, _ := os.Hostname()
	rep.info("host.os", "This machine", fmt.Sprintf("%s, %s/%s, %d CPU(s)", host, runtime.GOOS, runtime.GOARCH, runtime.NumCPU()))

	if runtime.NumCPU() < 2 {
		rep.warn("host.cpu", "CPU", "1 CPU", "The API transcodes video and drives a headless browser; give it at least 2.")
	}
	if mem := totalMemoryBytes(); mem > 0 {
		gb := float64(mem) / (1 << 30)
		detail := fmt.Sprintf("%.1f GB", gb)
		switch {
		case gb < 3.5:
			rep.fail("host.mem", "Memory", detail, "The API (with Chromium and ffmpeg), the renderer (1-2 GB) and Redis do not fit. 8 GB is the working figure for all three on one host.")
		case gb < 7.5:
			rep.warn("host.mem", "Memory", detail, "Enough to rehearse. For production with the renderer on the same host, 8 GB is the working figure.")
		default:
			rep.pass("host.mem", "Memory", detail)
		}
	} else {
		rep.skip("host.mem", "Memory", "could not be read on this system")
	}
	if wd, err := os.Getwd(); err == nil {
		if free := freeDiskBytes(wd); free > 0 {
			gb := float64(free) / (1 << 30)
			detail := fmt.Sprintf("%.0f GB free where this is running", gb)
			if gb < 10 {
				rep.warn("host.disk", "Disk", detail, "The API image alone is several GB, and video transcoding uses scratch space.")
			} else {
				rep.pass("host.disk", "Disk", detail)
			}
		}
	}

	checkDocker(rep)

	if opt.Port > 0 {
		ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", opt.Port))
		if err != nil {
			rep.warn("host.port", fmt.Sprintf("Port %d", opt.Port), "already in use on this machine", "The rehearsal publishes the API there; pass --port to use another.")
		} else {
			ln.Close()
			rep.pass("host.port", fmt.Sprintf("Port %d", opt.Port), "free")
		}
	}

	if opt.SkipEgress {
		rep.skip("egress", "Outbound access", "skipped (--no-egress)")
		return
	}
	checkEgress(rep, cat, opt.Timeout)
}

func checkDocker(rep *Report) {
	path, err := exec.LookPath("docker")
	if err != nil {
		rep.warn("docker.cli", "Docker", "the docker command is not on this machine",
			"Needed only to rehearse here or to run the containers on this machine. On Windows install Docker Desktop (WSL 2 backend); on a server, Docker Engine.")
		return
	}
	out, err := exec.Command(path, "version", "--format", "{{.Client.Version}}|{{.Server.Version}}|{{.Server.Os}}").CombinedOutput()
	parts := strings.Split(strings.TrimSpace(lastLine(string(out))), "|")
	if err != nil || len(parts) < 3 || parts[1] == "" {
		rep.warn("docker.daemon", "Docker engine", "the docker command exists but no engine answered", "Start Docker Desktop (Windows, macOS) or the docker service (Linux).")
		return
	}
	if parts[2] != "linux" {
		rep.fail("docker.mode", "Docker runs "+parts[2]+" containers", "", "The VenueOS images are Linux (Alpine). In Docker Desktop choose 'Switch to Linux containers'.")
		return
	}
	rep.pass("docker.daemon", "Docker engine", "client "+parts[0]+", engine "+parts[1]+", Linux containers")
	if out, err := exec.Command(path, "compose", "version", "--short").CombinedOutput(); err == nil {
		rep.pass("docker.compose", "Docker Compose", strings.TrimSpace(string(out)))
	} else {
		rep.info("docker.compose", "Docker Compose", "not installed (the rehearsal does not need it)")
	}
}

func checkEgress(rep *Report, cat *Catalogue, timeout time.Duration) {
	c := &http.Client{
		Timeout:       timeout,
		Transport:     &http.Transport{Proxy: http.ProxyFromEnvironment, TLSHandshakeTimeout: timeout, DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	type outcome struct {
		e    EgressHost
		err  error
		date time.Time
		sent time.Time
	}
	results := make([]outcome, len(cat.Egress))
	var wg sync.WaitGroup
	for i, e := range cat.Egress {
		wg.Add(1)
		go func(i int, e EgressHost) {
			defer wg.Done()
			req, _ := http.NewRequest(http.MethodHead, "https://"+e.Host+"/", nil)
			req.Header.Set("User-Agent", "venueos-handover-kit")
			sent := time.Now()
			resp, err := c.Do(req)
			o := outcome{e: e, err: err, sent: sent}
			if err == nil {
				if d, perr := http.ParseTime(resp.Header.Get("Date")); perr == nil {
					o.date = d
				}
				resp.Body.Close()
			}
			results[i] = o
		}(i, e)
	}
	wg.Wait()

	var okReq, okOpt []string
	var skew time.Duration
	haveSkew := false
	for _, o := range results {
		if o.err != nil {
			st, fix := Warn, "Optional: only the named feature needs it."
			if o.e.Required {
				st, fix = Fail, "Open outbound HTTPS (port 443) from the new host to this name. It serves: "+o.e.Why+"."
			}
			rep.add("egress."+o.e.Host, st, "Outbound to "+o.e.Host, explainNetErr(o.err)+" - needed for "+o.e.Why, fix)
			continue
		}
		if o.e.Required {
			okReq = append(okReq, o.e.Host)
		} else {
			okOpt = append(okOpt, o.e.Host)
		}
		if !o.date.IsZero() && !haveSkew {
			skew = o.sent.Sub(o.date)
			haveSkew = true
		}
	}
	if len(okReq) > 0 {
		rep.pass("egress.required", "Outbound access the product cannot run without", strings.Join(okReq, ", "))
	}
	if len(okOpt) > 0 {
		rep.pass("egress.optional", "Outbound access for optional features", strings.Join(okOpt, ", "))
	}
	if haveSkew {
		if skew < 0 {
			skew = -skew
		}
		if skew > 30*time.Second {
			rep.warn("host.clock", "This machine's clock", fmt.Sprintf("about %s away from internet time", skew.Round(time.Second)),
				"Sign-in codes, token expiry and synchronised playback all depend on the clock. Enable time synchronisation.")
		} else {
			rep.pass("host.clock", "This machine's clock", "within a few seconds of internet time")
		}
	}
	if p := os.Getenv("HTTPS_PROXY") + os.Getenv("https_proxy"); p != "" {
		rep.info("egress.proxy", "An outbound proxy is configured on this machine", "requests above went through HTTPS_PROXY. The API container needs the same route out - and a WebSocket-capable route IN.")
	}
}

func lastLine(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	return lines[len(lines)-1]
}
