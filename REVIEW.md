# Review

Reviews of pull requests in this repository follow A38, the central quality rules of DFX: see
[docs/a38.md in DFXswiss/agent](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md). This file adds only the
review rules below.

## News reaches the user as an event, never on a schedule

See [CONTRIBUTING.md](CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based). Follow
each piece of news the diff touches from its source to the screen: does any new or changed step of that way wait for a
schedule (cron, timer, repeated request) where it should be pushed?

- If yes, it is a blocking defect, also when the interval is short, when existing code does the same or when the pull
  request calls it temporary.
- A scheduled comparison beside the pushed way passes only when it meets point 6 of the rule.
- A stream that stays down or leaves a gap after an interruption (point 5), and a reload that asks no source or hides
  that it is still working (point 4), are blocking defects.
- A pull request that relies on a source without events and lacks what point 7 demands has a blocking defect.

## The app holds no authority

See [CONTRIBUTING.md](CONTRIBUTING.md#the-app-holds-no-authority).

- New code in which the app decides a role, access, an entitlement, eligibility, a fee or limit, transaction or
  compliance policy, holds a secret of a server or orchestrates server calls into one business operation is a defect,
  also when the check `scripts/checks/frontend-authority.mjs` does not find it.
- A feature switch that grants or widens a role, access, a permission or eligibility, or that mirrors a server switch to
  decide what the server decides (the shape of DFXswiss/app#2184), is a defect.
- An action shown without a capability of the API, or shown when the capability is missing, unknown or not loaded (not
  failing closed), is a defect.
- A pull request that adds a file, a rule, a text or a higher count to `scripts/checks/frontend-authority-debt.json` is a
  defect. Lowering or removing an entry with the code it counts is correct.

## Every page and every API call within its maximum response time

See [Response times](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#response-times) of the A38
method and [CONTRIBUTING.md](CONTRIBUTING.md#every-page-and-every-api-call-within-its-maximum-response-time).

- A pull request that adds or changes a page, or an API call the app makes, without figures measured at a volume like
  production's is a defect, except as the provisional point below allows; figures from an empty or small database are
  no proof. A value over the maximum of its
  endpoint is no defect when it is recorded in the known violations of
  `docs/response-time-inventory.md` with its cause.
- While the owner holds the heavy runs, a missing figure that only such a run can deliver is no defect when the page or
  call is entered as not measured in `docs/response-time-inventory.md`, section "Not measured while the heavy runs are
  held", with the reason and the run that will deliver the figure. A missing figure that a permitted run can deliver
  stays a defect, and figures from an empty or small database stay no proof. This provision lapses when the owner
  releases the heavy runs; the entries marked as not measured are then measured.
- A page that waits for one request before it starts the next, or requests its code after its data, is a defect.
- The review judges the reason of every maximum above the default that the pull request adds or raises (`max_reason` in
  `docs/response-times.csv`, the reason in `docs/response-time-inventory.md`). A raise without a written reason, or with
  one that does not follow from what the endpoint does (it is slow today, the test machine), is a defect. So is a
  maximum of a call that differs from the list of the repository that serves it (its `docs/response-times.csv`; for a
  call of DFXswiss/backend no measurement can reach, its line in `scripts/response-times/requests.jsonl` there).
- A slow request explained with the test machine is a defect.

## No app switch for a feature that depends on the backend

See [Feature switches](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#feature-switches) of the
A38 method and [CONTRIBUTING.md](CONTRIBUTING.md#a-feature-switch-exists-only-once).

- A new switch in `src/config/features/` for a feature that depends on the backend is a merge blocker.

## No app pull request waits for the backend

See [CONTRIBUTING.md](CONTRIBUTING.md#no-app-pull-request-waits-for-the-backend).

- A pull request that may be merged or deployed only once a backend pull request or deployment is ready is a merge
  blocker: in its text ("Merge order: after DFXswiss/backend#1234", "backend first") or in fact (against the current
  `develop` of the backend it fails a check, breaks a page or changes existing behaviour). The fix removes the
  dependency; waiting for the backend is no fix.
- A companion pull request named for information is no defect.

## Switching a feature on or off is a one-line change

See rule 6 of the [A38 quality rules](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#pull-request-quality-rules)
and [CONTRIBUTING.md](CONTRIBUTING.md#switching-a-feature-on-or-off-is-a-one-line-change). Tests of this repository quote
this sentence: A test that pins the shipped value of a real switch is a defect.
