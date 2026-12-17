# Every page and every API call of app.dfx.swiss within 100 ms

Status: accepted, rule of the owner. This is the decision record of this repository for the rule; the rule is binding
like every rule of [CONTRIBUTING.md](../CONTRIBUTING.md), which states it in its section "Every page and every API call
within 100 ms".

## The owner's words

> die 100 ms regel will ich auch für app.dfx.swiss

> Ich will keine RUnner Schwankungs ausreden, ich will eine top performante api

The rule is the one of agent.dfx.swiss, carried over as it is written there: rule E-87 of DFXswiss/agent ("every API
call answers within 100 ms", its ADR-1191) and the page budget of DFXswiss/agent `docs/platform/spec/06-web.md`
section 12.2a ("alle seiten auf agent sollen innert 100 ms geladen werden").

## Decision

### 1. Every API call within 100 ms

No API call of app.dfx.swiss may take longer than 100 ms, for every single request of every route. One request over
100 ms breaks the rule; a median, a 95th or a 99th percentile is only an aid for reports, never the bound.

The calls are every request this app sends to `api.dfx.swiss` (front-api, and behind it the DFX backend for every
route and wallet-api for `/v1/wallet/*`), and every database statement behind such a call: a statement that alone
needs longer than 100 ms breaks the rule, also when the call answers in time by chance.

The measure starts when the server that answers the call has received the request line and the headers, and ends
when it has handed the last byte of the answer to the transport; every wait inside the server (for a worker, a
database connection, a lock, a call to another service) counts. A call front-api answers itself holds the bound at
front-api (its README); a call it forwards holds the bound at the backend or wallet-api that answers it, and front-api
does not cut a forwarded request (its CONTRIBUTING.md, "This process").

### 2. Every page within 100 ms

A signed-in visitor who opens a page inside the app (a link, back or forward) sees its content within 100 ms of the
navigation: measured in the full-stack harness (`e2e-stack/`, the real backends and databases, network time zero),
on the desktop profile, from the navigation to the first moment at which no API request the visit started is open
and no loading indicator is shown. The page reads what it shows at every visit, so the 100 ms bind the servers' time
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

A wait endpoint (front-api README, "Wait-endpoint exception"; in the DFX API a route with the path segment `wait`)
holds its request on purpose; its opening and its answer once the awaited event is there hold
the bound, the time it waits does not count. No other call is exempt, and only the owner adds one.

### 4. A violation is a product defect

A call, a statement or a page over the bound is a product defect. It is repaired in a pull request of its own, with
the figures before and after, measured as above. It is never explained with the noise of a test machine and never
answered with a higher bound: the calls are made fast enough to stay far under 100 ms on the machines the CI runs on.

### 5. Enforcement

- The timing tests run in the normal CI of each repository, on every pull request with its light checks: a test fails
  when a single request of a call, or a page visit, takes longer than 100 ms.
- [docs/100-ms-inventory.md](100-ms-inventory.md) lists every call and page of the app with its measured figures and
  every known violation, until it lists none.
