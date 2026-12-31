# Every page and every API call within its maximum response time

Status: accepted. The rule is in the A38 method,
[Response times](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#response-times). This is the
decision record of how this repository keeps it; [CONTRIBUTING.md](../CONTRIBUTING.md) sums it up in its section
"Every page and every API call within its maximum response time".

The owner's order of 2026-12-30 gave every endpoint a maximum of its own, 500 ms by default. It replaced the rule in
force until then: 100 ms for every call, every page and every database statement, and 50 ms at its server for a request
a page waits for. A figure recorded before that day was judged by those bounds, and its record says so.

## Scope

In this repository the rule covers every page as well as every API call of app.dfx.swiss, and the noise of a runner is
never an excuse.

That a violation in this repository is documented and holds no merge says the method; how it is documented here says
section 4. One more exception holds in this repository and in DFXswiss/backend only: while the owner holds the heavy
runs, a figure only such a run can deliver may be missing and is entered as not measured (section 4, provisional).

## Decision

### 1. Every API call within the maximum of its endpoint

Every endpoint has its own maximum response time. The default is 500 ms. An endpoint may have a higher one when what it
does needs it, and the reason is written down with the maximum (section 3). Every single request stays within the
maximum of its endpoint: no average and no percentile makes up for one above it, and no timeout and no error answer
hides one.

The calls are every request this app sends to `api.dfx.swiss` (front-api, and behind it the DFX backend for every
route and wallet-api for `/v1/wallet/*`), and every database statement behind such a call. A statement has the same
default of 500 ms; one behind an endpoint with a higher maximum may take as long as that endpoint. A request a page
waits for has the maximum of its endpoint and no stricter one.

The endpoints of these calls belong to other repositories, and the list of the response times there defines their
maximum: that of DFXswiss/backend for the routes of the DFX API, that of DFXswiss/wallet-api for `/v1/wallet/*`, that of
DFXswiss/front-api for what front-api answers itself. That list is `docs/response-times.csv` there; for a call of
DFXswiss/backend no measurement can reach, which has no row in it, the line of the call in
`scripts/response-times/requests.jsonl` there defines the maximum and its reason. Where
[docs/response-time-inventory.md](response-time-inventory.md) lists such a call, its row copies that maximum and names
the repository. The two stay equal because only the defining list is changed on purpose: a difference is a defect of the
row here, which is then corrected to the defining list.

The measure starts when front-api, the server at `api.dfx.swiss` that receives the call, has received the request line
and the headers, and ends when it has handed the last byte of the answer to the transport; when the client leaves
first, it ends when the servers stop working on the request. Every wait counts: for a worker, a database connection,
a lock, the forwarding to the DFX backend or wallet-api and their whole work, and a call to another service. A call
front-api forwards is held to its maximum end to end at front-api, not only at the server behind it. This is a measure,
not a deadline: front-api does not cut a forwarded request (its CONTRIBUTING.md, "This process"). Only the network
before the request reaches front-api and after it handed the last byte does not count.

The repository that serves a call may define a measure of its own for it, in its `docs/response-time-rule.md`; the call
is then judged by that one. DFXswiss/wallet-api does so for two calls (its section 2). An event stream is judged by its
opening: "The measure of an event stream (`GET /v1/wallet/events`) ends when the service has handed the first event to
the transport. The time the stream stays open is no answer time." front-api, which forwards it, judges it until its head
is sent. The
[hard rule on events](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based)
requires the open event stream of wallet-api; its response time is bound as this rule defines it: 500 ms to the first
event, by that measure of wallet-api. The long poll `GET /v1/wallet/spark/send/{id}` is judged by its own work: "The wait for a change of the send,
up to 20 s, is no part of it."

### 2. Every page within its maximum

Every page has its own maximum too, 500 ms by default, in its row of `docs/response-times.csv` (`max_ms`, and
`max_reason` for a higher one). This repository defines it.

A signed-in visitor who opens a page inside the app (a link, back or forward) sees its content within that time of the
navigation: measured in the full-stack harness (`e2e-stack/`, the real backends and databases, network time zero)
with data of a volume like production's, on the desktop profile, from the navigation to the frame in which a CSS
selector of the page's content is visible (its data shown, its charts drawn as far as they are in view). The page
reads what it shows at every visit, so its maximum binds the servers' time and the browser's work together. The requests
a page waits for run side by side, and the code a page needs is requested beside its data, not after it.

The cold load of a new tab (document, scripts, fonts) is no in-app visit; its bounds are those of the build (size of
the initial JavaScript).

### 3. A higher maximum needs a reason

A maximum above the default stands with its reason, in the same row. The reason names what the endpoint does that needs
the time, not how long it takes today: "it is slow" is none. The reason that holds by the nature of a call is a wait by
design for something outside the request, with a bound of its own: a held request that waits for another actor, or a
call that waits for the confirmation of a transaction it sent. The value is that bound plus the default for the call's
own work. There is no list of exemptions: a call that waits is judged like every other one, against its own maximum.

For a call the repository that serves it sets value and reason (section 1), and its row decides. That an answer is a
whole file (a PDF, a receipt, a CSV export) is no reason here by itself: such a call has the default unless its row
there gives a reason, and on 2026-12-30 no row of a file call of this app did. Each call of this app with a higher
maximum has a row in [docs/response-time-inventory.md](response-time-inventory.md), section "Calls with a higher
maximum", that copies both; this repository derives no value of its own.

`node scripts/response-times/check.js` and `node scripts/response-times/update.js --check` are red on a page without a
maximum and on a maximum above the default without a reason. Whether a reason holds is judged by the review of the pull
request that writes it. A maximum below the default needs no reason. A maximum is changed only on purpose, by hand in
the CSV file; no measurement changes it.

A call or a page over its maximum without such a reason keeps the maximum and is a violation. It is made faster: an
index or a better query, a figure kept up to date when the data changes, a result prepared in the background and stored,
accept and return (the call stores the order and answers at once; the client follows it with calls that each answer
within their maximum), or a call to another system moved out of the request into a job. This is the target of front-api
(its `docs/target.md`).

Not allowed: a higher maximum without a reason or for one client or environment; measuring something narrower than
section 1 (only the handler, only the time to the first byte, a percentile), unless it is the measure the repository
that serves the call defines for it (section 1); dropping data or cutting an answer below what the visitor needs.

### 4. A violation is a product defect

A call or a page over its maximum is a product defect, and so is a statement over its own (section 1: 500 ms, or the
maximum of the endpoint behind which it runs where that is higher). That one in this repository is documented and holds
no merge, also when the pull request itself adds or changes the call or page, says the
[method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#response-times).

The task that measures a violation records it with its figures and its cause in
[docs/response-time-inventory.md](response-time-inventory.md) (in
the pull request of its own job when that pull request is in this repository and its scope allows a document change,
otherwise, as for a switch pull request, in its answer) and reports it; it does not rebuild that call or page. The
repair starts only when it is ordered, and is then a pull request of its own, with the figures before and after,
measured as above; a figure only a held heavy run can deliver may be missing as the provisional paragraph below
allows, and every figure a permitted run can deliver is supplied. It is never repaired behind a feature switch, and
once ordered the repair never waits for another feature. A violation of a call, a statement or a page is never hidden,
never excused, never explained with the noise of a test machine and never answered with a higher maximum whose only
reason is the violation.

A pull request that adds or changes a page or a call measures it at a volume like production's (the rows of the tables
it reads, as production has them) and records the figures, except as the next paragraph provides; a measurement on an
empty or small database is no proof. A value over the maximum goes into the known violations of
[docs/response-time-inventory.md](response-time-inventory.md) with its cause.

A figure only a held heavy run can deliver (provisional). As long as the owner holds the heavy runs (the heavy test runs
of the section "Tests on demand" of [CONTRIBUTING.md](../CONTRIBUTING.md), among them the full-stack runs, and the heavy
runs of DFXswiss/backend), a figure this decision asks for that only such a run can deliver may be missing. The pull
request then enters the page or call in [docs/response-time-inventory.md](response-time-inventory.md), section "Not
measured while the heavy runs are held", as not measured, with the reason and the run that will deliver the figure. The
missing figure does not block the merge and is no defect of the pull request. Where a permitted run can deliver the
figure (a light check, or a measurement the task runs itself outside the heavy runs), the pull request still measures it
at a volume like production's; a measurement on an empty or small database stays no proof and never takes the place of
the missing figure. The provision lapses when the owner releases the heavy runs: the pages and calls entered as not
measured are then measured as this decision says, and each entry leaves that section with its figures, a value over the
maximum going into the known violations. The provision holds only in this repository and in DFXswiss/backend; agent,
wallet-api and front-api keep the rule fully strict.

### 5. What the rule requires of its enforcement

The rule requires the following; this decision states them as requirements, not as things that exist:

- A measurement of the response times that judges every single request of a call and every page visit against the
  maximum of its own endpoint, and every statement against its own (section 1: 500 ms, or the maximum of the endpoint
  behind which it runs where that is higher), measured as above, at a volume like production's, unless that violation is
  recorded with its measured figures and cause in the known violations of
  [docs/response-time-inventory.md](response-time-inventory.md). It is kept apart from the tests of the software (since
  DFXswiss/app#2601, CONTRIBUTING.md, "Heavy tests and response times"): it judges in its own list
  `docs/response-times.csv` and its own checks (`scripts/response-times/`), and no test of a test run fails on a time.
  Today it measures pages, on a small stack; single calls, statements and the volume of production are still to come.
- The servers record the duration of every request, per route, as section 1 measures it, and of every statement,
  without bodies, parameters or secrets; a metric of these durations and an alarm for every single request and
  statement over its maximum; a view of the routes and statements that broke it recently.
- A statement timeout and pool settings that fit the rule, a bound on every wait for a lock inside a request, and a
  bound on identical work that runs at the same time.
- [docs/response-time-inventory.md](response-time-inventory.md) lists every call and page of the app with its maximum
  and its measured figures, the reason of every maximum above the default, and every known violation with its figures
  and, once its repair is ordered, the pull request that repairs it; while the provision of section 4 holds, it also
  lists the pages and calls not measured because only a held heavy run can deliver their figures.
