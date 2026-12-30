# Every page and every API call of app.dfx.swiss within 100 ms

Status: accepted. The rule is in the A38 method,
[Response times](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#response-times). This is the
decision record of how this repository keeps it; [CONTRIBUTING.md](../CONTRIBUTING.md) sums it up in its section
"Every page and every API call within 100 ms".

## Scope

In this repository the rule covers every page as well as every API call of app.dfx.swiss, and the noise of a runner is
never an excuse.

The bound of the pages is the page budget of DFXswiss/agent `docs/platform/spec/06-web.md` section 12.2a, carried over
as it is written there. That a violation in this repository is documented and holds no merge says the method; how it is
documented here says section 4. One more exception holds in this repository and in DFXswiss/backend only: while the
owner holds the heavy runs, a figure only such a run can deliver may be missing and is entered as not measured
(section 4, provisional).

## Decision

### 1. Every API call within 100 ms

The calls are every request this app sends to `api.dfx.swiss` (front-api, and behind it the DFX backend for every
route and wallet-api for `/v1/wallet/*`), and every database statement behind such a call: a statement that alone
needs longer than 100 ms breaks the rule, also when the call answers in time by chance.

The measure starts when front-api, the server at `api.dfx.swiss` that receives the call, has received the request line
and the headers, and ends when it has handed the last byte of the answer to the transport; when the client leaves
first, it ends when the servers stop working on the request. Every wait counts: for a worker, a database connection,
a lock, the forwarding to the DFX backend or wallet-api and their whole work, and a call to another service. A call
front-api forwards is held to the bound end to end at front-api, not only at the server behind it. This is a measure,
not a deadline: front-api does not cut a forwarded request (its CONTRIBUTING.md, "This process"). Only the network
before the request reaches front-api and after it handed the last byte does not count.

### 2. Every page within 100 ms

A signed-in visitor who opens a page inside the app (a link, back or forward) sees its content within 100 ms of the
navigation: measured in the full-stack harness (`e2e-stack/`, the real backends and databases, network time zero)
with data of a volume like production's, on the desktop profile, from the navigation to the frame in which a CSS
selector of the page's content is visible (its data shown, its charts drawn as far as they are in view). The page
reads what it shows at every visit, so the 100 ms bind the servers' time
and the browser's work together. Every request a page waits for answers within 50 ms at its server, the requests a
page waits for run side by side, and the code a page needs is requested beside its data, not after it.

The cold load of a new tab (document, scripts, fonts) is no in-app visit; its bounds are those of the build (size of
the initial JavaScript).

### 3. Rebuild, never exempt

Work that needs longer is rebuilt so that the call still answers within the bound: an index or a better query, a
figure kept up to date when the data changes, a result prepared in the background and stored, accept and return (the
call stores the order and answers at once; the client follows it with calls that each answer within 100 ms), or a call
to another system moved out of the request into a job. This is the target of front-api (its `docs/target.md`).

Not allowed: raising the bound for a route, a client or an environment; a list of exemptions that anyone other than
the owner fills; measuring something narrower than section 1 (only the handler, only the time to the first byte, a
percentile); dropping data or cutting an answer below what the visitor needs.

This decision grants no exemption. Some calls the app makes cannot answer within 100 ms by their nature: a held
request that waits on purpose for another actor (in the DFX API a route with the path segment `wait`, and the routes
its own rules exempt from that segment, such as `GET /v1/lnurlp/tx/:id`), a call that waits for a chain confirmation
it started (the confirm routes of sell and swap), a live channel that stays open (the event stream of wallet-api) and a whole file in one answer (the file
downloads). Only the owner decides an exemption for such a call. Until then each one is open and listed in
[docs/100-ms-inventory.md](100-ms-inventory.md), section "Open calls", with a proposal: the opening and the answer
within 100 ms and the wait itself not counted for a held request or a channel, accept and return for a call that
waits for work it started, and a bound in bytes for a file. The
[hard rule on events](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based)
requires the open event stream of wallet-api; its response time is bound as the response-time rule of this repository
defines it.

### 4. A violation is a product defect

A call, a statement or a page over the bound is a product defect. That one in this repository is documented and holds
no merge, also when the pull request itself adds or changes the call or page, says the
[method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#response-times).

The task that measures a violation records it with its figures in [docs/100-ms-inventory.md](100-ms-inventory.md) (in
the pull request of its own job when that pull request is in this repository and its scope allows a document change,
otherwise, as for a switch pull request, in its answer) and reports it; it does not rebuild that call or page. The
repair starts only when it is ordered, and is then a pull request of its own, with the figures before and after,
measured as above; a figure only a held heavy run can deliver may be missing as the provisional paragraph below
allows, and every figure a permitted run can deliver is supplied. It is never repaired behind a feature switch, and
once ordered the repair never waits for another feature. A violation of a call, a statement or a page is never hidden,
never excused, never explained with the noise of a test machine and never answered with a higher bound: the calls are
made fast enough to stay far under 100 ms on the machines the CI runs on.

A pull request that adds or changes a page or a call measures it at a volume like production's (the rows of the tables
it reads, as production has them) and records the figures, except as the next paragraph provides; a measurement on an
empty or small database is no proof. A value over the bound goes into the known violations of
[docs/100-ms-inventory.md](100-ms-inventory.md) with its cause.

A figure only a held heavy run can deliver (provisional). As long as the owner holds the heavy runs (the heavy test runs
of the section "Tests on demand" of [CONTRIBUTING.md](../CONTRIBUTING.md), among them the full-stack runs, and the heavy
runs of DFXswiss/backend), a figure this decision asks for that only such a run can deliver may be missing. The pull
request then enters the page or call in [docs/100-ms-inventory.md](100-ms-inventory.md), section "Not measured while
the heavy runs are held", as not measured, with the reason and the run that will deliver the figure. The missing figure
does not block the merge and is no defect of the pull request. Where a permitted run can deliver the figure (a light
check, or a measurement the task runs itself outside the heavy runs), the pull request still measures it at a volume
like production's; a measurement on an empty or small database stays no proof and never takes the place of the missing
figure. The provision lapses when the owner releases the heavy runs: the pages and calls entered as not measured are
then measured as this decision says, and each entry leaves that section with its figures, a value over the bound going
into the known violations. The provision holds only in this repository and in DFXswiss/backend; agent, wallet-api and
front-api keep the rule fully strict.

### 5. What the rule requires of its enforcement

The rule requires the following; this decision states them as requirements, not as things that exist:

- A measurement of the response times that judges every single request of a call, statement behind it and page visit
  against 100 ms, measured as above, at a volume like production's, unless that violation is recorded with its measured
  figures and cause in the known violations of [docs/100-ms-inventory.md](100-ms-inventory.md). It is kept apart from
  the tests of the software (since DFXswiss/app#2601, CONTRIBUTING.md, "Heavy tests and response times"): it judges in
  its own list `docs/response-times.csv` and its own checks (`scripts/response-times/`), and no test of a test run fails
  on a time. Today it measures pages, on a small stack; single calls, statements and the volume of production are still
  to come.
- The servers record the duration of every request, per route, as section 1 measures it, and of every statement,
  without bodies, parameters or secrets; a metric of these durations and an alarm for every single request and
  statement over the bound; a view of the routes and statements that broke it recently.
- A statement timeout and pool settings that fit the rule, a bound on every wait for a lock inside a request, and a
  bound on identical work that runs at the same time.
- [docs/100-ms-inventory.md](100-ms-inventory.md) lists every call and page of the app with its measured figures,
  every known violation with its figures and, once its repair is ordered, the pull request that repairs it, and the
  open calls, until it lists none; while the provision of section 4 holds, it also lists the pages and calls not
  measured because only a held heavy run can deliver their figures.
