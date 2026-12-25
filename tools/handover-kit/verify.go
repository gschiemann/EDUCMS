package main

import (
	"context"
	"crypto/rand"
	"crypto/sha1"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// verify is a black-box check of a running deployment. It sends only GET and
// OPTIONS requests and one WebSocket upgrade that it closes at once: it never
// signs in, never writes, and never touches the emergency routes.

type verifyOptions struct {
	API          string // API root, e.g. https://api.example.org (no /api/v1)
	Web          string // web origin, optional
	CORSOrigin   string // origin to test the CORS allowlist with (defaults to Web)
	ExpectCommit string // full or short commit the deployment must report
	Baseline     string // the API being left, to compare builds
	Timeout      time.Duration
	Insecure     bool // accept any certificate (rehearsal on plain http never needs it)
}

type healthBody struct {
	Status   string                 `json:"status"`
	Commit   string                 `json:"commit"`
	Checks   map[string]interface{} `json:"checks"`
	UptimeS  float64                `json:"uptime_s"`
	Boot     map[string]interface{} `json:"boot"`
	httpCode int
	raw      string
}

func normalizeRoot(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", fmt.Errorf("empty address")
	}
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return "", fmt.Errorf("%q is not an address", raw)
	}
	if u.Scheme != "https" && u.Scheme != "http" {
		return "", fmt.Errorf("%q: only http and https", raw)
	}
	// Accept a pasted .../api/v1 or .../api/v1/health and reduce it to the root.
	return u.Scheme + "://" + u.Host, nil
}

func newHTTPClient(timeout time.Duration, insecure bool) *http.Client {
	tr := &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           (&net.Dialer{Timeout: timeout}).DialContext,
		TLSHandshakeTimeout:   timeout,
		ResponseHeaderTimeout: timeout,
		TLSClientConfig:       &tls.Config{MinVersion: tls.VersionTLS12, InsecureSkipVerify: insecure}, // #nosec G402 -- only with the explicit --insecure flag
		DisableKeepAlives:     true,
	}
	return &http.Client{Transport: tr, Timeout: timeout + 5*time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func getHealth(c *http.Client, root, path string) (*healthBody, *http.Response, error) {
	req, _ := http.NewRequest(http.MethodGet, root+path, nil)
	req.Header.Set("User-Agent", "venueos-handover-kit")
	req.Header.Set("Accept", "application/json")
	resp, err := c.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	hb := &healthBody{httpCode: resp.StatusCode, raw: string(body)}
	_ = json.Unmarshal(body, hb)
	return hb, resp, nil
}

func describeChecks(m map[string]interface{}) string {
	if len(m) == 0 {
		return ""
	}
	order := []string{"db", "redis", "push", "ws_signer", "boot"}
	var parts []string
	seen := map[string]bool{}
	for _, k := range order {
		if v, ok := m[k]; ok {
			parts = append(parts, fmt.Sprintf("%s=%v", k, v))
			seen[k] = true
		}
	}
	for k, v := range m {
		if !seen[k] {
			parts = append(parts, fmt.Sprintf("%s=%v", k, v))
		}
	}
	return strings.Join(parts, " ")
}

func checksAllOK(m map[string]interface{}) bool {
	for _, v := range m {
		if s, ok := v.(string); !ok || s != "ok" {
			return false
		}
	}
	return true
}

func shortSHA(s string) string {
	if len(s) > 10 {
		return s[:10]
	}
	return s
}

func runVerify(rep *Report, opt verifyOptions) {
	if opt.Timeout <= 0 {
		opt.Timeout = 15 * time.Second
	}
	c := newHTTPClient(opt.Timeout, opt.Insecure)
	api := opt.API
	apiURL, _ := url.Parse(api)

	// --- 1. Liveness, and what build is running -----------------------------
	hb, resp, err := getHealth(c, api, "/api/v1/health")
	if err != nil {
		rep.fail("api.reach", "The API answers", explainNetErr(err),
			"Nothing else can be checked until "+api+"/api/v1/health answers. Check DNS, the certificate and that the platform routes to the container's port.")
		return
	}
	if hb.httpCode != 200 || hb.Status == "" {
		rep.fail("api.health", "GET /api/v1/health", fmt.Sprintf("HTTP %d, body starts %q", hb.httpCode, clip(hb.raw, 80)),
			"This must be the VenueOS API's own JSON answer. A platform error page here means the request is not reaching the container.")
		return
	}
	rep.pass("api.health", "GET /api/v1/health", fmt.Sprintf("HTTP 200, status=%s %s", hb.Status, describeChecks(hb.Checks)))

	// --- 2. Transport security ---------------------------------------------
	if apiURL.Scheme == "https" {
		checkTLS(rep, "api.tls", "API certificate", resp)
		if h := resp.Header.Get("Strict-Transport-Security"); h == "" {
			rep.warn("api.hsts", "API sends no Strict-Transport-Security header", "", "The application sets it; a proxy in front may be stripping response headers.")
		}
	} else if !isLocalHost(apiURL.Host) {
		rep.fail("api.tls", "The API is served over plain http", api, "Production cookies are Secure and screens refuse non-https servers: terminate TLS in front of the API.")
	} else {
		rep.skip("api.tls", "API certificate", "plain http on this machine (a rehearsal)")
	}

	// --- 3. The build -------------------------------------------------------
	switch {
	case hb.Commit == "" || hb.Commit == "dev" || hb.Commit == "unknown":
		rep.fail("api.commit", "The API reports which commit it runs", fmt.Sprintf("commit=%q", hb.Commit),
			"Set GIT_COMMIT_SHA to the deployed commit in the new platform's deploy step. The current platform injects it by itself; without it no deploy can be proven to have landed, and the post-deploy checks that wait for a commit never finish.")
	case opt.ExpectCommit != "" && !strings.HasPrefix(hb.Commit, opt.ExpectCommit) && !strings.HasPrefix(opt.ExpectCommit, hb.Commit):
		rep.fail("api.commit", "The API runs the expected commit", "running "+shortSHA(hb.Commit)+", expected "+shortSHA(opt.ExpectCommit), "Deploy the expected commit, or correct the expectation.")
	case opt.ExpectCommit != "":
		rep.pass("api.commit", "The API runs the expected commit", shortSHA(hb.Commit))
	default:
		rep.info("api.commit", "The API reports commit", hb.Commit)
	}
	// --- 4. The deploy gate, readiness, and the alert path ------------------
	for _, p := range []struct{ id, path, title, fix string }{
		{"api.started", "/api/v1/health/started", "Deploy gate /api/v1/health/started",
			"This is the address the platform's health check must use. 503 here means the database has not yet answered a real query."},
		{"api.ready", "/api/v1/health/ready", "Readiness /api/v1/health/ready",
			"503 means the API cannot reach its database from the new host: check DATABASE_URL, the firewall in front of the database, and its CA."},
		{"api.emergency", "/api/v1/health/emergency-path", "Alert path /api/v1/health/emergency-path",
			"This proves the chain a lockdown travels: database, Redis, push fan-out, message signer. Do not cut over while any part is not ok."},
	} {
		h, _, err := getHealth(c, api, p.path)
		switch {
		case err != nil:
			rep.fail(p.id, p.title, explainNetErr(err), p.fix)
		case h.httpCode != 200:
			rep.fail(p.id, p.title, fmt.Sprintf("HTTP %d %s", h.httpCode, describeChecks(h.Checks)), p.fix)
		case h.Status != "ok" || !checksAllOK(h.Checks):
			st := Warn
			if p.id == "api.emergency" {
				st = Fail
			}
			rep.add(p.id, st, p.title, fmt.Sprintf("HTTP 200 but status=%s %s", h.Status, describeChecks(h.Checks)), p.fix)
		default:
			rep.pass(p.id, p.title, describeChecks(h.Checks))
		}
	}
	if v, ok := hb.Checks["redis"]; ok && fmt.Sprint(v) != "ok" {
		rep.fail("api.redis", "Redis as seen by the API", fmt.Sprintf("redis=%v", v),
			"Without Redis alerts fall back to polling and scheduled jobs lose their single-leader lock.")
	}

	// --- 5. Clock -----------------------------------------------------------
	checkClock(rep, c, api)

	// --- 6. The real-time channel screens use ------------------------------
	checkWebSocket(rep, api, opt)

	// --- 7. Who may call the API from a browser ----------------------------
	corsOrigin := opt.CORSOrigin
	if corsOrigin == "" {
		corsOrigin = opt.Web
	}
	if corsOrigin != "" {
		checkCORS(rep, c, api, corsOrigin)
	} else {
		rep.skip("api.cors", "CORS allowlist", "no web address given (--web)")
	}

	// --- 8. The build being left -------------------------------------------
	if opt.Baseline != "" {
		bh, _, err := getHealth(c, opt.Baseline, "/api/v1/health")
		switch {
		case err != nil:
			rep.warn("baseline", "The current platform's API answers", explainNetErr(err), "Cannot compare builds.")
		case bh.Commit == hb.Commit:
			rep.pass("baseline", "Old and new run the same commit", shortSHA(hb.Commit))
		default:
			rep.warn("baseline", "Old and new run DIFFERENT commits", "current platform "+shortSHA(bh.Commit)+", new host "+shortSHA(hb.Commit),
				"Cut over between two copies of the same build, so that the only thing changing is where it runs.")
		}
	}

	// --- 9. The web app -----------------------------------------------------
	if opt.Web != "" {
		checkWeb(rep, c, opt.Web, api, hb)
	}

	rep.info("not.checked", "What this cannot see from outside",
		"TRUSTED_PROXY_HOPS (whether the audit log records the real client address), outgoing mail, payment webhooks, third-party redirect addresses and an alert on real glass. The handover document's cut-over checklist covers each.")
}

func checkTLS(rep *Report, id, title string, resp *http.Response) {
	if resp == nil || resp.TLS == nil || len(resp.TLS.PeerCertificates) == 0 {
		rep.skip(id, title, "no TLS details available")
		return
	}
	cert := resp.TLS.PeerCertificates[0]
	days := int(time.Until(cert.NotAfter).Hours() / 24)
	issuer := cert.Issuer.CommonName
	if issuer == "" && len(cert.Issuer.Organization) > 0 {
		issuer = cert.Issuer.Organization[0]
	}
	detail := fmt.Sprintf("valid, chain verified, expires in %d days (%s), issued by %s, %s",
		days, cert.NotAfter.Format("2006-01-02"), issuer, tlsVersionName(resp.TLS.Version))
	if len(resp.TLS.PeerCertificates) < 2 {
		rep.warn(id, title, detail+"; the server sent no intermediate certificate",
			"Android WebViews on signage hardware do not fetch missing intermediates: a screen would sit on 'Connecting'. Serve the full chain.")
		return
	}
	switch {
	case days < 7:
		rep.fail(id, title, detail, "Renew it before cut-over, and make sure renewal is automatic.")
	case days < 30:
		rep.warn(id, title, detail, "Confirm renewal is automatic on the new platform.")
	default:
		rep.pass(id, title, detail)
	}
}

func tlsVersionName(v uint16) string {
	switch v {
	case tls.VersionTLS13:
		return "TLS 1.3"
	case tls.VersionTLS12:
		return "TLS 1.2"
	default:
		return fmt.Sprintf("TLS 0x%04x", v)
	}
}

func checkClock(rep *Report, c *http.Client, api string) {
	req, _ := http.NewRequest(http.MethodGet, api+"/api/v1/realtime/time", nil)
	req.Header.Set("User-Agent", "venueos-handover-kit")
	t0 := time.Now()
	resp, err := c.Do(req)
	if err != nil {
		rep.warn("api.time", "Clock endpoint /api/v1/realtime/time", explainNetErr(err), "Synchronised playback and stale-push recovery read this endpoint.")
		return
	}
	defer resp.Body.Close()
	rtt := time.Since(t0)
	var body struct {
		ServerNow float64 `json:"serverNow"`
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode != 200 || json.Unmarshal(raw, &body) != nil || body.ServerNow == 0 {
		rep.fail("api.time", "Clock endpoint /api/v1/realtime/time", fmt.Sprintf("HTTP %d", resp.StatusCode), "Screens measure their clock offset here; it must answer {\"serverNow\": <milliseconds>}.")
		return
	}
	server := time.UnixMilli(int64(body.ServerNow))
	skew := time.Now().Add(-rtt / 2).Sub(server)
	abs := time.Duration(math.Abs(float64(skew)))
	detail := fmt.Sprintf("server and this machine differ by %s", abs.Round(10*time.Millisecond))
	if abs > 30*time.Second {
		rep.warn("api.time", "Clock agreement", detail,
			"One of the two clocks is wrong. If it is the server's, sign-in codes and token expiry misbehave: enable time synchronisation on the new host.")
	} else {
		rep.pass("api.time", "Clock agreement", detail)
	}
}

// checkWebSocket performs a real RFC 6455 opening handshake against /realtime at
// the API ROOT (not under /api/v1) and closes the socket without sending a
// frame. A reverse proxy that does not forward the Upgrade header fails here.
func checkWebSocket(rep *Report, api string, opt verifyOptions) {
	const id, title = "api.realtime", "Real-time channel: WebSocket upgrade at /realtime"
	const fix = "Screens receive alerts over this socket. The proxy in front of the API must forward 'Upgrade: websocket' for the path /realtime at the API root, allow long-lived connections, and pass X-Forwarded-For on the upgrade request."
	u, _ := url.Parse(api)
	keyBytes := make([]byte, 16)
	_, _ = rand.Read(keyBytes)
	key := base64.StdEncoding.EncodeToString(keyBytes)
	sum := sha1.Sum([]byte(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")) // #nosec G401 -- SHA-1 is what RFC 6455 specifies for the handshake
	wantAccept := base64.StdEncoding.EncodeToString(sum[:])

	tr := &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           (&net.Dialer{Timeout: opt.Timeout}).DialContext,
		TLSHandshakeTimeout:   opt.Timeout,
		ResponseHeaderTimeout: opt.Timeout,
		ForceAttemptHTTP2:     false,
		TLSNextProto:          map[string]func(string, *tls.Conn) http.RoundTripper{},                                                        // HTTP/1.1 only: an upgrade cannot ride HTTP/2
		TLSClientConfig:       &tls.Config{MinVersion: tls.VersionTLS12, InsecureSkipVerify: opt.Insecure, NextProtos: []string{"http/1.1"}}, // #nosec G402
	}
	defer tr.CloseIdleConnections()
	ctx, cancel := context.WithTimeout(context.Background(), opt.Timeout+5*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, api+"/realtime", nil)
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "websocket")
	req.Header.Set("Sec-WebSocket-Version", "13")
	req.Header.Set("Sec-WebSocket-Key", key)
	req.Header.Set("User-Agent", "venueos-handover-kit")
	req.Header.Set("Origin", u.Scheme+"://"+u.Host)
	resp, err := tr.RoundTrip(req)
	if err != nil {
		rep.fail(id, title, explainNetErr(err), fix)
		return
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusSwitchingProtocols:
		if got := resp.Header.Get("Sec-WebSocket-Accept"); got != wantAccept {
			rep.fail(id, title, "HTTP 101, but the Sec-WebSocket-Accept answer is wrong - something other than a WebSocket server replied", fix)
			return
		}
		rep.pass(id, title, "HTTP 101 Switching Protocols with a valid handshake; the socket was closed without sending anything")
	case resp.StatusCode == http.StatusTooManyRequests:
		rep.warn(id, title, "HTTP 429 - the gateway refused this address as rate-limited", "Run again in a minute. If it persists, every caller may be sharing one address: see TRUSTED_PROXY_HOPS.")
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		rep.warn(id, title, fmt.Sprintf("HTTP %d at the upgrade", resp.StatusCode), "The request reached something that refused it before the handshake. The VenueOS gateway accepts the socket and authenticates afterwards, so a refusal here usually comes from a proxy or firewall rule.")
	default:
		rep.fail(id, title, fmt.Sprintf("HTTP %d instead of 101 Switching Protocols", resp.StatusCode), fix)
	}
}

func checkCORS(rep *Report, c *http.Client, api, origin string) {
	want, err := originOf(origin)
	if err != nil {
		rep.skip("api.cors", "CORS allowlist", "the web address is not a URL")
		return
	}
	preflight := func(o string) (allowOrigin, allowCreds string, code int, err error) {
		req, _ := http.NewRequest(http.MethodOptions, api+"/api/v1/health", nil)
		req.Header.Set("Origin", o)
		req.Header.Set("Access-Control-Request-Method", "GET")
		req.Header.Set("User-Agent", "venueos-handover-kit")
		resp, err := c.Do(req)
		if err != nil {
			return "", "", 0, err
		}
		defer resp.Body.Close()
		return resp.Header.Get("Access-Control-Allow-Origin"), resp.Header.Get("Access-Control-Allow-Credentials"), resp.StatusCode, nil
	}
	ao, ac, code, err := preflight(want)
	switch {
	case err != nil:
		rep.fail("api.cors", "The API accepts the web app's origin", explainNetErr(err), "")
	case ao != want:
		rep.fail("api.cors", "The API accepts the web app's origin", fmt.Sprintf("preflight HTTP %d, Access-Control-Allow-Origin=%q, expected %q", code, ao, want),
			"ALLOWED_ORIGINS on the new host must contain "+want+" exactly. Without it the dashboard cannot sign in.")
	case !strings.EqualFold(ac, "true"):
		rep.fail("api.cors", "The API accepts the web app's origin", "origin allowed, but Access-Control-Allow-Credentials is not true", "A proxy may be rewriting CORS headers; let the application answer preflights itself.")
	default:
		rep.pass("api.cors", "The API accepts the web app's origin", want+", with credentials")
	}
	// A throwaway origin on a shared hosting apex. Production must not allow it;
	// the development fallback does - so this also proves NODE_ENV=production.
	const stranger = "https://venueos-handover-check.vercel.app"
	ao, _, _, err = preflight(stranger)
	switch {
	case err != nil:
	case ao == stranger || ao == "*":
		rep.fail("api.cors_closed", "The API refuses an unknown origin", "it allowed "+stranger,
			"The API is not running with NODE_ENV=production and ALLOWED_ORIGINS, or a proxy is adding permissive CORS headers. Any website could make signed-in requests.")
	default:
		rep.pass("api.cors_closed", "The API refuses an unknown origin", "no allow header for a stranger's origin")
	}
}

func checkWeb(rep *Report, c *http.Client, web, api string, apiHealth *healthBody) {
	get := func(path string) (*http.Response, string, error) {
		req, _ := http.NewRequest(http.MethodGet, web+path, nil)
		req.Header.Set("User-Agent", "venueos-handover-kit")
		resp, err := c.Do(req)
		if err != nil {
			return nil, "", err
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
		return resp, string(body), nil
	}
	resp, _, err := get("/")
	if err != nil {
		rep.fail("web.reach", "The web app answers", explainNetErr(err), "Check DNS and the certificate for "+web)
		return
	}
	if resp.StatusCode >= 500 {
		rep.fail("web.reach", "The web app answers", fmt.Sprintf("HTTP %d on /", resp.StatusCode), "")
	} else {
		rep.pass("web.reach", "The web app answers", fmt.Sprintf("HTTP %d on /", resp.StatusCode))
	}
	if strings.HasPrefix(web, "https://") {
		checkTLS(rep, "web.tls", "Web certificate", resp)
	}

	// The player page, and which API the build was compiled against.
	presp, _, err := get("/player")
	if err != nil || presp.StatusCode != 200 {
		code := 0
		if presp != nil {
			code = presp.StatusCode
		}
		rep.fail("web.player", "The player page /player", fmt.Sprintf("HTTP %d %s", code, errString(err)), "Every screen loads this page.")
	} else {
		rep.pass("web.player", "The player page /player", "HTTP 200")
		policy := presp.Header.Get("Content-Security-Policy-Report-Only")
		apiU, _ := url.Parse(api)
		wsScheme := "wss"
		if apiU.Scheme == "http" {
			wsScheme = "ws"
		}
		connect := cspDirective(policy, "connect-src")
		switch {
		case policy == "" || len(connect) == 0:
			rep.skip("web.baked_api", "Which API the web build was compiled against", "the player page sends no report-only policy to read it from")
		case contains(connect, api) && contains(connect, wsScheme+"://"+apiU.Host):
			rep.pass("web.baked_api", "The web build was compiled against this API", api+" (http and WebSocket) is named in the player page's policy")
		default:
			var others []string
			for _, src := range connect {
				if strings.HasPrefix(src, "https://") && src != "https:" && !strings.Contains(src, "*") {
					others = append(others, src)
				}
			}
			rep.fail("web.baked_api", "The web build was compiled against a DIFFERENT API", "the player page names "+strings.Join(others, ", ")+", not "+api,
				"The API address is compiled into the web bundle (NEXT_PUBLIC_API_URL). Set it on the web deployment and REBUILD; changing the variable alone does nothing. Until then screens keep talking to the old API.")
		}
	}

	// The service worker that keeps the never-evicted emergency media.
	sresp, _, err := get("/sw-player.js")
	switch {
	case err != nil || sresp.StatusCode != 200:
		rep.fail("web.sw", "The player's service worker /sw-player.js", errString(err), "Offline playback and the emergency media cache depend on it.")
	case !strings.Contains(sresp.Header.Get("Content-Type"), "javascript"):
		rep.fail("web.sw", "The player's service worker /sw-player.js", "served as "+sresp.Header.Get("Content-Type"), "A browser refuses a service worker that is not served as JavaScript.")
	default:
		rep.pass("web.sw", "The player's service worker /sw-player.js", "HTTP 200, JavaScript")
	}

	// The same-origin gateway: screens that cannot reach the API host fall back
	// to the web origin, which forwards a short list of paths to the API.
	gh, _, err := getHealth(c, web, "/api/v1/health")
	switch {
	case err != nil:
		rep.warn("web.gateway", "Same-origin gateway (web address -> API)", explainNetErr(err), "")
	case gh.httpCode != 200 || gh.Commit == "":
		rep.warn("web.gateway", "Same-origin gateway (web address -> API)", fmt.Sprintf("HTTP %d from %s/api/v1/health", gh.httpCode, web),
			"Screens on networks that block the API host rely on this path. It needs NEXT_PUBLIC_API_URL at build time and GATEWAY_SHARED_SECRET on both sides.")
	case gh.Commit != apiHealth.Commit:
		rep.fail("web.gateway", "The gateway reaches a different build than this API", "gateway "+shortSHA(gh.Commit)+", API "+shortSHA(apiHealth.Commit),
			"The web deployment still forwards to another API. Rebuild the web app with NEXT_PUBLIC_API_URL set to the new address.")
	case math.Abs(gh.UptimeS-apiHealth.UptimeS) > 120:
		rep.warn("web.gateway", "The gateway seems to reach a different API process", fmt.Sprintf("uptime %.0f s through the gateway, %.0f s directly", gh.UptimeS, apiHealth.UptimeS),
			"Same build, different process: the web deployment may still forward to the old API. (Expected only if more than one replica runs - and exactly one should.)")
	default:
		rep.pass("web.gateway", "Same-origin gateway reaches this API", "same commit and the same process uptime through "+web+"/api/v1/health")
	}
}

// cspDirective returns the source list of one directive of a CSP header.
func cspDirective(policy, name string) []string {
	for _, part := range strings.Split(policy, ";") {
		f := strings.Fields(part)
		if len(f) > 0 && strings.EqualFold(f[0], name) {
			return f[1:]
		}
	}
	return nil
}

func contains(xs []string, want string) bool {
	for _, x := range xs {
		if strings.EqualFold(strings.TrimRight(x, "/"), strings.TrimRight(want, "/")) {
			return true
		}
	}
	return false
}

func clip(s string, n int) string {
	s = strings.Join(strings.Fields(s), " ")
	if len(s) > n {
		return s[:n] + "..."
	}
	return s
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return explainNetErr(err)
}

// explainNetErr turns Go's network errors into the sentence an operator needs.
func explainNetErr(err error) string {
	if err == nil {
		return ""
	}
	msg := err.Error()
	switch {
	case strings.Contains(msg, "no such host"):
		return "the name does not resolve in DNS (" + lastPart(msg) + ")"
	case strings.Contains(msg, "certificate signed by unknown authority"):
		return "the certificate chain does not verify: unknown authority or a missing intermediate certificate"
	case strings.Contains(msg, "certificate is valid for"), strings.Contains(msg, "not valid for"):
		return "the certificate does not cover this hostname"
	case strings.Contains(msg, "certificate has expired"):
		return "the certificate has expired"
	case strings.Contains(msg, "connection refused"):
		return "connection refused: nothing is listening on that address and port"
	case strings.Contains(msg, "Client.Timeout"), strings.Contains(msg, "i/o timeout"), strings.Contains(msg, "deadline exceeded"):
		return "no answer before the timeout"
	case strings.Contains(msg, "malformed HTTP response"), strings.Contains(msg, "server gave HTTP response to HTTPS client"):
		return "the port answered, but not with the expected protocol (http/https mismatch?)"
	}
	return clip(msg, 160)
}

func lastPart(s string) string {
	if i := strings.LastIndex(s, ": "); i >= 0 {
		return s[i+2:]
	}
	return s
}
