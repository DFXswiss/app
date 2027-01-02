# CI runner budget

The budget per push or PR update is in the A38 method,
[Start and budget of the checks](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#start-and-budget-of-the-checks);
how this repository stays within it says [Default CI budget](../CONTRIBUTING.md#default-ci-budget).
Which running time counts toward it says
[Default CI budget](https://github.com/DFXswiss/agent/blob/develop/CONTRIBUTING.md#default-ci-budget) of
DFXswiss/agent. The [workflow table](ci-workflows.md) shows which workflows can start and how long a run takes from its
start to its end. One row can account for several runs and each run can have several jobs.

## A push to develop with an open release PR

Pushing to `develop` starts three workflows, [DEV CI/CD](../.github/workflows/dev.yml),
[Auto Release PR](../.github/workflows/auto-release-pr.yaml) and the light checks of
[PR CI](../.github/workflows/pr.yml). The same push updates the head of an open `develop` → `staging` release PR. Its `pull_request` event
(`synchronize`) starts one more run, [Release source branch](../.github/workflows/release-source-branch.yml). The
release PR runs no PR CI of its own and shows the checks of the push runs of its head. Auto Release PR checks both
release pairs and opens missing PRs. An existing PR updates independently of that job.

The measurement below is from before PR CI ran on this push. PR CI adds, counted from the durations in the comments of
`pr.yml` and not yet measured on a push:

| Job                        | Seconds                                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------------------- |
| `Lint and Markdown format` | about 120                                                                                       |
| `Build and test`           | up to 106 for the checkout and the packages, then Jest: up to 222 for the whole suite           |
| **Sum with the 337 below** | **about 563 without Jest, which leaves 37 for its scope; up to about 785 with the whole suite** |

So a push whose Jest scope is more than a few files, and every push that needs the whole suite, passes the budget of
600 s at these maxima. The light checks on `develop` are kept all the same: the A38 method asks for them on every push of
the integration branch in the same section as the budget. To keep the sum small, Jest runs in its scope and the type
check is left to the app build of DEV CI/CD on the same commit.

For [commit 239daaf](https://github.com/DFXswiss/app/commit/239daaf59621058155ffff9401c1ae386289cc00), the merge of
#2298, and the then open [release PR #2289](https://github.com/DFXswiss/app/pull/2289) on 2026-12-19, the three runs
used **05:37** (337 s) of runner time in four jobs, 263 s under budget. This is one measurement of one push. It does
not guarantee that a later push stays within the budget.

| Event      | Run                                                                               |  Jobs | With runner | Runner time |
| ---------- | --------------------------------------------------------------------------------- | ----: | ----------: | ----------: |
| Push       | [DEV CI/CD](https://github.com/DFXswiss/app/actions/runs/50495581430)             |     2 |           2 |       04:48 |
| Push       | [Auto Release PR](https://github.com/DFXswiss/app/actions/runs/50495581436)       |     1 |           1 |       00:26 |
| Release PR | [Release source branch](https://github.com/DFXswiss/app/actions/runs/50495585073) |     1 |           1 |       00:23 |
| **Total**  | **05:14 push + 00:23 release PR**                                                 | **4** |       **4** |   **05:37** |

### Job times in seconds

| Job                   | Run                   | Seconds |
| --------------------- | --------------------- | ------: |
| Lint and build        | DEV CI/CD             |     255 |
| Deploy to DEV         | DEV CI/CD             |      33 |
| Create Release PR     | Auto Release PR       |      26 |
| Release source branch | Release source branch |      23 |
| **Total**             |                       | **337** |

`Lint and build` installs the packages once, runs eslint and builds the app and the widget. `Deploy to DEV` starts
only after it succeeded. This push ran no Jest test. All four jobs are first attempts and succeeded.

Only the runs this push and its release PR update started count. The Actions list of the same SHA keeps growing with
runs of other events, and those do not belong to this total. Examples are the cancellation runs of a branch that
someone creates at this commit, the cancellation runs from closing #2289 and the `release gate` runs from comments on
#2298. Their jobs are skipped and use no runner. The merge of #2289 also pushed `staging`, which is a separate
event with its own budget. A check count can change as jobs start and cannot measure runner time.

## Jest and full PR checks

A pull request into `develop` gets the light checks of PR CI when the Hub dispatches them: after its Review 1, or without
one for the exceptions of the [CI start rule](../CONTRIBUTING.md#ci-start-rule). Their
job `Build and test` runs the type check and Jest in its scope, with the whole suite where the scope asks for it, and
builds nothing. Two jobs of a few seconds set the commit statuses of the two light jobs; the second one also sets
`heavy test rows`, one more call and no job of its own.

A push to `develop` runs the light checks again, with Jest in the scope of what changed since the newest earlier commit
whose `Build and test` passed. A push to `staging` runs no Jest. The deploy workflow of each lints and builds, then
deploys.

A push to `main` runs no Jest and no build. Its `Build and test` passes only when the release gate passed on its tree,
and otherwise fails.

### The other events in seconds

These are estimates, not measured sums. Their basis is the durations in the comments of `pr.yml`, the mean active times
of successful first attempts up to 2026-12-17 (up to 20 runs per workflow: overlapping successful jobs counted once, no
waiting for a runner), and for the type check one run in a test VM with 4 cores (tr-f4124432e48f).

| Event                       | Job                                             | Seconds                                                                       |
| --------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------- |
| Pull request into `develop` | `Lint and Markdown format`                      | about 120                                                                     |
|                             | `Build and test`                                | up to 106 for the checkout and the packages, 20 for the types, Jest up to 222 |
|                             | `Announce the light checks`                     | about 10, assumed: one call per status                                        |
|                             | `Report the light checks`                       | about 10, assumed: one call per status                                        |
|                             | Code Quality (GitHub-managed)                   | 122                                                                           |
|                             | **Sum**                                         | **about 388 without Jest, up to about 610 with the whole suite**              |
| Push to `staging`           | `Lint and build`                                | about 285: the mean of STG CI/CD, 318, without its deploy job                 |
|                             | `Deploy to STG`                                 | about 33, as `Deploy to DEV` above, which lacks its last step, a short check  |
|                             | `Create Release PR`                             | 24                                                                            |
|                             | `Release source branch`                         | 21                                                                            |
|                             | `release gate`                                  | 12                                                                            |
|                             | **Sum**                                         | **about 375**                                                                 |
| Push to `main`              | `Lint and Markdown format`                      | about 120                                                                     |
|                             | `Build and test`, which only looks for evidence | about 30, assumed: a checkout of up to 19 and a few calls                     |
|                             | **Sum**                                         | **about 150**                                                                 |

A pull request that needs the whole Jest suite is about 10 s over the budget of 600 s when every part takes its maximum;
the two status jobs are 20 s of it. They are kept, because GitHub counts no check run of a dispatch.

No heavy check runs in the CI, neither automatically nor by hand ([CI start rule](../CONTRIBUTING.md#ci-start-rule)),
so none counts here.

## Reading the workflow table

- The `PR` column holds what a pull request into `develop` starts. What a release pull request starts stands in the
  column of its **target** branch, beside what a push of that branch starts.
  When ordinary PR CI into `develop` starts is in the A38 method,
  [Start and budget of the checks](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#start-and-budget-of-the-checks);
  here a draft is no exception and the `ci` label is no condition ([CI start rule](../CONTRIBUTING.md#ci-start-rule)). The Hub's
  automatic dispatch counts even though the event is `workflow_dispatch`.
  Include any automatic Code Quality jobs GitHub runs for the change.
- The time of PR CI in the `PR` column is no proof that a run started on a given pull request. The Hub reads
  `lifecycle.light_workflows` of `.github/pr-guard.json` ([#2267](https://github.com/DFXswiss/app/pull/2267)) only
  with a controller version that supports the key ([DFXswiss/agent#1683](https://github.com/DFXswiss/agent/pull/1683),
  which #2267 requires to be deployed first). Look for a `workflow_dispatch` run of the listed workflow on that PR's
  head created after its Review 1 record. The `triggering_actor` of its first attempt names the account that started
  it; count a person's dispatch separately as manual. The Hub skips its dispatch when the head already has a run of
  that workflow created at or after its Review 1 record, so such a run is no blocker. When a head that meets the
  conditions of [The gate](../CONTRIBUTING.md#the-gate) has no run of the listed workflow created since its Review 1
  record, or the platform reports the guard configuration as unreadable, report it as a blocker of that head's light
  checks. A pull request of a measuring run and one no task leads need no Review 1 record
  ([CI start rule](../CONTRIBUTING.md#ci-start-rule)); there look for the Hub's run on the head itself. A missing run adds
  no runner time.
- PR CI runs on pushes to `develop` and `main` and on a dispatch; it has no `pull_request` trigger. A push to `develop`
  or `staging` also starts its deploy workflow ([DEV CI/CD](../.github/workflows/dev.yml), [STG CI/CD](../.github/workflows/stg.yml))
  and Auto Release PR, and the release PR it moves runs
  [Release source branch](../.github/workflows/release-source-branch.yml), which also checks edits, label changes and
  readiness, and fails when the merge has another tree than the head. The release PR shows the checks of the push runs
  of its head (see [Default CI budget](../CONTRIBUTING.md#default-ci-budget)). A push to `staging` also starts the
  `release gate` run of the release PR into `main`. Updating a release PR alone does not deploy its target branch.
- The [release gate](../.github/workflows/release-gate-main.yml) judges `staging` → `main`. It runs when that
  PR opens or gets a commit and when a person re-runs it, and is separate from the tests
  of the gate, the heavy test run `tooling/release gate`, which runs outside the CI.
- A dash means no automatic runner work there. The line below the table names the workflows that start nowhere by
  themselves: PRD and handbook deployment are disabled on GitHub, and the cancellation workflow skips its only job and
  uses no runner.
- A cell is the mean time of a run from its start to its end, in minutes, waiting for a runner included
  ([source of the times](../scripts/checks/ci-workflows.mjs)). `not measured` means that it runs there but no recorded run
  gave its time. A time in round brackets is that of the jobs that carry out a deployment; it is exempt from the
  limits and does not count in `Total`.
- Two limits hold for the times without brackets: at most 3 minutes for a run and at most 10 for the `Total` of a column
  (rule 8 of [A38](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md)). A value over a limit is an open defect;
  the check of the table prints each one and does not fail for it.
- `Total` adds the times of a column that stand without brackets. It is no runner time and cannot establish budget
  compliance: parallel jobs count once in it, waits for runners count as well. The DEV run of 239daaf took 05:12 from
  creation to completion and consumed 04:48 of runner time in two jobs one after the other.

## Reproduce the total

1. Identify the push by branch, SHA and time. Match its automatic follow-ups by the PR number, head,
   base and event. A SHA alone can include unrelated comments and other branches. Count a shared run only once.
2. Fetch all pages of jobs for the first attempt of each automatic run. Count each job ID once. Include failures
   and time spent before cancellation. Skipped jobs and cancellations without a runner contribute zero.
   Report unfinished work as partial. List manual runs and retries (attempt 2 and later) separately.
3. Sum each assigned job's `completed_at - started_at` in seconds. Compare the sum with the
   [budget](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#start-and-budget-of-the-checks), counted here
   as 600 runner-seconds, before rounding. The following read-only example uses the first attempts of the three runs
   of 239daaf.

```bash
set -euo pipefail
for run in 50495581430 50495581436 50495585073; do
  gh api --paginate "repos/DFXswiss/app/actions/runs/$run/attempts/1/jobs?per_page=100" --jq '.jobs[]' || exit 1
done | jq -s '
  unique_by(.id)
  | if any(.status != "completed") then error("incomplete jobs") else . end
  | map(select(.conclusion != "skipped" and (.runner_id // 0) > 0))
  | map((.completed_at | fromdateiso8601) - (.started_at | fromdateiso8601))
  | add'
```

The result is 337 runner-seconds.
