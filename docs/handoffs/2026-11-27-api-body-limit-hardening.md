# Route body limits match the router; parser refusals answer their own 4xx (2026-11-27)

Branch `claude/api-body-limit-hardening`, cut from `origin/master` 4234dde0f. API only; no schema, no
environment variable, no web or player code. Written by Claude Fable 5.2 in Claude Code (an earlier
session on the same branch stopped mid-way; this one reviewed and finished its uncommitted work).
Consequential class (device routes, security-adjacent): the owner merges, a different vendor reviews.

## Situation

`apps/api/src/main.ts` mounts a small body parser for four device routes ahead of the global 5 MB
one: telemetry 32 KB, play log 64 KB, game state 16 KB, player logs 1 MB. Three things were off.

1. **Path.** The mounts are regular expressions; the Express router ignores case and accepts one
   trailing slash. Three of the four patterns were case-sensitive, so a differently cased spelling of
   the route reached the handler through the 5 MB parser (and a differently cased player-logs upload
   arrived with no body, because only the route's text parser reads `text/plain`).
2. **Content type.** Each route parser read one type. A form-encoded body on any of the four routes,
   and a JSON body on player-logs, was read by the global parsers at 5 MB. The handlers' own
   `Content-Length` check stops a declared length; a chunked body has none.
3. **Status.** body-parser refuses with a plain error carrying `type` and `status`. The global filter
   answered 500 for anything that is not an `HttpException` and reported it as a server fault, so an
   oversize body, an unsupported encoding and an unsupported charset each looked like our error.
   Game state had a local re-raise for the 413 only.

## What changed

- `apps/api/src/common/route-body-parsers.ts` (new): the telemetry and play-log mounts move out of
  `main.ts` into functions the spec mounts too. Every pattern is case-insensitive, allows one trailing
  slash, takes `[^/]+` for the id. `jsonRouteParsers(limit)` is JSON plus a form parser with the same
  limit. An oversize body continues as the route's own 413 code (the one the handler's backstop sends).
- `apps/api/src/screens/game-state-body.ts`: uses the shared mount; its local re-raise is now the
  shared one. Same code `SCREEN_GAME_STATE_BODY_TOO_LARGE`, its HTTP spec unchanged and passing.
- `apps/api/src/player-logs/player-logs-body.ts`: pattern case-insensitive; JSON and form parsers at
  1 MB after the text parser.
- `apps/api/src/common/body-parser-errors.ts` (new): `classifyBodyParserError` maps a listed
  body-parser `type` that itself carries a 4xx to a fixed code and message.
  `bodyParserErrorHandler`, mounted in `main.ts` after the last parser, re-raises it as an
  `HttpException`. `AllExceptionsFilter` uses the same classifier as a backstop.
- `telemetry.controller.ts`, `play-log.controller.ts`: the in-handler 413 comes from the same factory
  as the parser's. Same code, same message, same status.

| body-parser `type` | status | `code` |
|---|---|---|
| `entity.too.large` | 413 | `REQUEST_BODY_TOO_LARGE` (or the route's own code on the four routes with one) |
| `entity.parse.failed` | 400 | `REQUEST_BODY_MALFORMED` |
| `encoding.unsupported` | 415 | `REQUEST_BODY_ENCODING_UNSUPPORTED` |
| `charset.unsupported` | 415 | `REQUEST_BODY_CHARSET_UNSUPPORTED` |
| `parameters.too.many` | 413 | `REQUEST_BODY_TOO_MANY_PARAMETERS` |
| `request.size.invalid` | 400 | `REQUEST_BODY_SIZE_MISMATCH` |
| `request.aborted` | 400 | `REQUEST_ABORTED` |
| `querystring.parse.rangeError` (a form nested deeper than 32 levels) | 400 | `REQUEST_BODY_TOO_DEEP` |
| no `type`; status exactly 400 and a decoder `code` (`Z_*`, `ZSTD_error_*`): a gzip, deflate or zstd body that does not decompress | 400 | `REQUEST_BODY_ENCODING_INVALID` |

The last two rows were added in the repair round (see Review). The decoder row is the one refusal
with no `type`: the parser re-raises the decoder's own stream error with status 400, so the match is
on that exact shape, not on "has a status".

Anything else stays a 500:

- a listed type whose status is not 4xx;
- `stream.not.readable` (a parser 500);
- `entity.verify.failed` (403), deliberately: the parser raises it when a `verify` callback throws,
  and the only such callbacks (the two webhook raw parsers in `main.ts`) store the bytes and never
  throw, so reaching it would be a fault in our own callback and should be reported;
- an error that merely has a `status` field, and a decoder `code` with no status or a status other
  than 400 (our own zlib call failing);
- a 400 with no `type` whose `code` is not a decoder code (a socket error while reading, say).

The answer is the fixed envelope; never the parser's message (V8's JSON error quotes the body), never
a stack.

**One behaviour change a client can see:** a malformed JSON body was already a 400 (Nest maps a
`SyntaxError`), with the parser's message and code `BAD_REQUEST`; it is now a 400 with
`REQUEST_BODY_MALFORMED` and a fixed message. A search of `apps/web/src` and `apps/player` for a
client that reads the old message found none (`grep -rn "Unexpected token\|is not valid JSON"`:
only local `JSON.parse` handling).

## Evidence

All from `apps/api`, each through the machine lock. Logs are in the session scratch directory
(not committed); the commands reproduce them.

| Run | Command | Result |
|---|---|---|
| Red, content type (tests written before the fix) | `npx jest --watchman=false src/common/route-body-parsers.http.spec.ts` | 10 failed, 144 passed, 154 |
| Green, the two new specs | `npx jest --watchman=false src/common/body-parser-errors.http.spec.ts src/common/route-body-parsers.http.spec.ts` | 2 suites, 190 passed, 0 failed |
| Green, the area | `npx jest --watchman=false src/common src/telemetry src/play-log src/player-logs src/screens/game-state src/controller-prefix` | 22 suites, 589 passed, 0 failed |
| Negative control A: remove the `i` flag from the three patterns | route spec | 51 failed, 103 passed |
| Negative control B: classifier unused in the filter, handler passes through | both specs | 32 failed, 158 passed |
| Negative control C: remove the same-limit JSON and form parsers | route spec | 10 failed, 144 passed |
| Restored | both specs | 190 passed |
| **Repair round.** Red (specs written before the fix) | `npx jest --watchman=false src/common/body-parser-errors.http.spec.ts src/common/route-body-parsers.http.spec.ts src/player-logs/player-logs.http.spec.ts` | 56 failed, 238 passed, 294 |
| Green, same command | | 3 suites, 294 passed, 0 failed |
| Negative control D1: remove the `querystring.parse.rangeError` row | same command | 11 failed, 283 passed |
| Negative control D2: the decoder branch returns `null` | same command | 45 failed, 249 passed |
| Negative control E1 to E4: comment out one mount call in `main.ts` (telemetry, play log, game state, player logs) | same command | 3, 1, 1, 2 failed |
| Negative control E5: comment out `app.use(bodyParserErrorHandler)` | same command | 2 failed |
| Negative control E6, E7: the error handler, then the telemetry mount, behind `if (process.env.__never)` | same command | 2 failed each |
| Negative control E8: the error handler moved above the global parsers | same command | 1 failed |
| Negative control F1: the route wrapper calls `next()` instead of `next(err)` for a non-413 error | same command | 36 failed, 258 passed |
| Repair round: green, the area (same command as the area row above) | | 22 suites, 688 passed, 0 failed |
| Build (re-run after the repair round) | `pnpm turbo run build --filter=api` | 4 tasks successful |
| Tenant isolation | `node apps/api/tools/check-tenant-isolation.cjs` | 0 unscoped, baseline 0/0 |
| Env declared | `node apps/api/tools/check-env-declared.cjs` | 0 errors, 0 warnings |
| Env docs | `node apps/api/tools/generate-env-docs.cjs --check` | both files match |
| Lint, the new or rewritten files (repair round: the classifier, the three specs, the reader) | `npx eslint <files>` | clean |

The route spec drives a real Nest app wired in `main.ts` order. Per route, per spelling the router
accepts (canonical, upper case, mixed case, trailing slash, upper case plus trailing slash, encoded
id segment, query string, upper case plus trailing slash plus query): a small body reaches the
handler; a body one byte over the limit is 413 with the route's code and the handler never runs; the
same body chunked with no `Content-Length` is 413 too. Four spellings the router answers 404 for
(two trailing slashes, an encoded letter in a fixed segment, a doubled slash, an encoded slash) are
pinned as 404, which is why no parser needs to cover them. The limit is checked exact on each route
(at the limit 201, one over 413).

Added in the repair round. Per route, on the canonical and the upper-case path, seven refusals that
are not "too large" (malformed JSON, an unread `Content-Encoding`, junk gzip, truncated gzip, junk
deflate, junk zstd, a 40-level form) each answer their own 4xx with the fixed envelope, the handler
never runs and nothing is reported. The same bodies are sent down the global chain, with and without
the error middleware. An absolute-form request target (`POST http://host/PATH`) is pinned per route.

The spec reads `main.ts` from its syntax tree (`apps/api/test/main-bootstrap.ts`, the TypeScript
compiler API), not from its text. Each of the four mount calls and `app.use(bodyParserErrorHandler)`
must be exactly one direct statement of `bootstrap()`, in order around the two global parsers; no
parser call anywhere in the file may sit after the error handler or outside `bootstrap()`; no
`return` or `throw` statement may precede the handler; no `app.use` may take a RegExp literal or a
`new` expression. The reader itself is tested against edited copies of `main.ts` (line comment, block
comment, dead branch, duplicate call). `player-logs.http.spec.ts` uses the same reader.

## Investigation 1: why the product behaved this way

Each route mount was written as an inline pattern at the time its route shipped, by copying the one
above it. The pattern expressed the canonical path; nothing compared it with what the router accepts.
Game state (the newest) had the `i` flag, the other three did not. The status gap is older: the
filter's "not an `HttpException` is a 500" rule predates every route-scoped parser.

## Investigation 2: why our system let it through

The existing specs for these routes sent the canonical path with a JSON body. A test that only sends
the spelling the author had in mind proves the pattern matches itself. Two were also inline in
`main.ts`, so no spec could mount the same thing. Now all four are functions the spec mounts, the
spec sends every accepted spelling and both parsed content types, and it fails if a hand-written
pattern returns to `main.ts`.

The first version of this change repeated two of those mistakes, and review caught both. The status
table was written from the parser's documented `type` list, not from what the installed parser
raises: a decoder error has no `type`, and the form parser's depth error was missed. And the only
link between the HTTP spec and what production mounts was a text search of `main.ts`, which a
commented-out call passes; the API has no unused-import check in the build, in CI lint or in the
pre-commit hook to catch it either. Both now have a test that goes red.

## Risk

- A form-encoded or JSON body over a route's limit that used to be buffered and then refused by the
  handler is now refused by the parser. Players send JSON (telemetry, play log), the bridge sends
  JSON (game state), the APK sends `text/plain` (logs); none sends more than its limit.
- Player-logs over 1 MB sent as JSON or form used to be a 400 `PLAYER_LOGS_BODY_TOO_LARGE` from the
  handler; it is now a 413 `REQUEST_BODY_TOO_LARGE` from the parser. The APK's `text/plain` path
  already answered 413.
- 4xx parser refusals no longer create Sentry events. That is the intent; a real parser fault (5xx)
  still does.
- Not the emergency path: no emergency route, guard, signer or audit write is touched.

## Rollback

Revert the commit. No migration, no configuration, no stored data.

## Unverified

- Not deployed, not on `master`, CI not run: local evidence only.
- The full API jest suite was not run, only the suites listed.
- No WebKit or Chromium run: the change has no browser surface (no file under `apps/web`).
- No request was sent to a deployed API. Whether the edge in front of Railway normalises case or
  refuses large chunked bodies before they reach the process was not measured.
- Other routes keep the global 5 MB limit; this change does not survey them. Device and
  unauthenticated POST routes (render proof, cache status, refresh ack, the OTA state report and
  others) still buffer up to 5 MB before any guard or the throttle runs. Follow-up: a small global
  default with 5 MB scoped to the bug-report route. Not started.
- A Brotli body that does not decompress is not mapped (its decoder codes differ). It cannot reach a
  parser: `rejectBrotliRequestBody` answers 415 first in `main.ts`. The specs here do not mount that
  guard, and no Brotli body is sent.
- A zstd body cut short raised no decoder error on Node 22 here (the stream ends, and the partial
  text then fails to parse as `REQUEST_BODY_MALFORMED`); only junk zstd is pinned.
- A bad percent-encoding in a path parameter (`/api/v1/screens/%FF/telemetry`) was already, on
  `master`, a 400 whose code is `Bad Request` and whose message repeats the path text. Not changed
  here; follow-up: map `URIError` to a fixed code and message.
- The syntax-tree check covers statements of `bootstrap()`. It does not prove `bootstrap()` is
  called, nor catch an `app` variable reassigned to something else.

## Review

Self-review of the inherited uncommitted work, before finishing it:

| Finding | Disposition |
|---|---|
| Inherited patch covered path spelling but not content type: a form body (all four routes) or a JSON body (player-logs) still reached the global 5 MB parsers | Fixed: same-limit parsers per route; red 10 first, green, negative control C |
| Inherited specs and classifier | Kept as written; 166 passed before any change of mine |
| Filter alone cannot fix the malformed-JSON message (Nest maps `SyntaxError` first) | Already handled by the error middleware; the spec pins the difference |
| `expose = true` in the filter branch | Correct: the message is the fixed one from the table, never the parser's |
| Webhook raw-body mounts (string paths) | No change needed: a string path in `app.use` is a case-insensitive prefix match, wider than the router |
| Pre-existing lint errors in `telemetry.controller.ts`, `main.ts`, the filter (183 problems across the four) | Not touched: unrelated to this change, a reformat would bury the diff |
| A different vendor's review | Open: required before merge |

Repair round, after two independent verifications of the first commit:

| Finding | Disposition |
|---|---|
| Must fix: two parser 4xx refusals still answered 500 and were reported: a compressed body that does not decompress (status 400, no `type`, a decoder `code`), and `querystring.parse.rangeError` | Fixed in `body-parser-errors.ts`: `REQUEST_BODY_ENCODING_INVALID` and `REQUEST_BODY_TOO_DEEP`. Specs first (56 red), green 294, negative controls D1 and D2. An error that only has a `status` is still a 500 (the `upstream` 404 spec is unchanged) |
| Must fix: the `main.ts` assertions were a text search; a commented-out or dead-branch mount passed them and the build | Fixed: `main.ts` is read from its syntax tree. Negative controls E1 to E8 each go red |
| Should fix: nothing pinned that a route parser passes a non-413 error on (with `next()` the handler ran with no body) | Fixed: seven refusals per route on two spellings; negative control F1, 36 red |
| Should fix: `player-logs.http.spec.ts` had the same text-search check | Fixed: same reader; control E4 fails in that suite too |
| Should fix: absolute-form request target not pinned | Fixed: two tests per route |
| Should fix: "wired like main.ts" overstated | Fixed: the header now says the parser section, and names what is not mounted |
| Should fix: the inline-pattern check only matched `app.use(/^` | Fixed: any RegExp literal or `new` expression as the first argument of `app.use` |
| Should fix: `entity.verify.failed` (403) pinned as a 500 against the goal's wording | Kept a 500 on purpose; reason written in the classifier and under the table above |
| Should fix: protection against the malformed-JSON echo depends on the error handler being last | Fixed in the same check: no parser call may follow the handler, anywhere in `main.ts` |
| Should fix: bad percent-encoding in a path parameter | Not done: predates this change, named under Unverified |
| Should fix: other routes on the 5 MB default | Not done: named under Unverified as a follow-up |
| Found while writing the specs: `supertest` JSON-encodes a `Buffer` sent as `application/json`, so the first draft's "truncated gzip" was not that | Fixed before the red run counted: those requests send exact bytes |
