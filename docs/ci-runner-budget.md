# CI runner budget

The [budget](../CONTRIBUTING.md#default-ci-budget) is 10 runner-minutes (600 seconds) per push or PR update.
Count **all automatic jobs**, including follow-ups. Two jobs running side by side for three minutes each spend six
runner-minutes. The [workflow table](ci-workflows.md) shows which workflows can start. One row can account for
several runs and each run can have several jobs.

## A push to develop with an open release PR

Pushing to `develop` starts two workflows, [DEV CI/CD](../.github/workflows/dev.yml) and
[Auto Release PR](../.github/workflows/auto-release-pr.yaml). [PR CI](../.github/workflows/pr.yml) does not run on
it. The same push updates the head of an open `develop` → `staging` release PR. Its `pull_request` event
(`synchronize`) starts one more run, [Release source branch](../.github/workflows/release-source-branch.yml). The
release PR runs no PR CI and shows the checks of the DEV CI/CD push run of its head. Auto Release PR checks both
release pairs and opens missing PRs. An existing PR updates independently of that job.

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
#2298. Their only job is skipped and uses no runner. The merge of #2289 also pushed `staging`, which is a separate
event with its own budget. A check count can change as jobs start and cannot measure runner time.

## Jest and full PR checks

A pull request into `develop` gets the light checks of PR CI after its Review 1, when the Hub dispatches them. Their
job `Build and test` runs the type check and Jest in its scope, with the whole suite where the scope asks for it, and
builds nothing.

A push to `develop` or `staging` runs no Jest. Its deploy workflow lints and builds, then deploys.

A push to `main` runs no Jest and no build. Its `Build and test` passes only with the evidence of a full run on its
tree and otherwise fails with the command that starts one by hand.

The full run `PR CI full` is PR CI started by hand without `base`. It runs every light check, the whole Jest suite, both
builds, the release gate tests and the PRD deploy test. Nothing starts it automatically, so it counts against no
automatic budget. The release gate into `main` requires a successful full run on the head of the release PR.

## The former process (until #2298)

Until #2298 was merged on 2026-12-19, a push to `develop` started three workflows, DEV CI/CD, PR CI and Auto Release
PR. The release PR's `synchronize` started PR CI and Release source branch, so PR CI ran twice. For
[commit 58d6f85](https://github.com/DFXswiss/app/commit/58d6f8540461544b8d871a8fd6e42bbfa1fd90ac) and
[release PR #2265](https://github.com/DFXswiss/app/pull/2265) on 2026-12-18, the five runs used **38:28** of runner
time, **28:28 over budget**. This measured one push, including the work done before cancellation.

| Event      | Run                                                                               |   Jobs | With runner | Runner time |
| ---------- | --------------------------------------------------------------------------------- | -----: | ----------: | ----------: |
| Push       | [DEV CI/CD](https://github.com/DFXswiss/app/actions/runs/50382539983)             |      4 |           4 |       09:52 |
| Push       | [PR CI](https://github.com/DFXswiss/app/actions/runs/50382539912)                 |      6 |           5 |       13:53 |
| Push       | [Auto Release PR](https://github.com/DFXswiss/app/actions/runs/50382539749)       |      1 |           1 |       00:21 |
| Release PR | [PR CI](https://github.com/DFXswiss/app/actions/runs/50382546464)                 |      6 |           5 |       14:01 |
| Release PR | [Release source branch](https://github.com/DFXswiss/app/actions/runs/50382546604) |      1 |           1 |       00:21 |
| **Total**  | **24:06 push + 14:22 release PR**                                                 | **18** |      **16** |   **38:28** |

These five runs had 15 initial jobs (5 + 5 in PR CI, 3 in DEV CI/CD and 2 single jobs), followed by
`Deploy to DEV` and two `Build and test` summaries. The jobs API listed 18 jobs. The summaries were cancelled
before a runner started, so only 16 jobs consumed runner time. The same SHA also showed seven skipped cancellation
jobs from another branch and ten skipped release gate jobs from comment events, which used no runners.

| Job                               | DEV push |      PR CI push | PR CI release PR |
| --------------------------------- | -------: | --------------: | ---------------: |
| Lint and test                     |      282 |               — |                — |
| Lint and Markdown format (failed) |        — |             173 |              143 |
| Unit tests                        |        — | 295 (cancelled) |              318 |
| Build app                         |      140 |             126 |              147 |
| Build widget                      |      133 |             115 |              111 |
| Release gate tests                |        — |             124 |              122 |
| Build and test (cancelled)        |        — |               0 |                0 |
| Deploy to DEV                     |       37 |               — |                — |
| **Total**                         |  **592** |         **833** |          **841** |

At that time DEV CI/CD deployed after its own lint and test job and both builds. All three runs built the app and
widget, and DEV and PR CI on push ran the full Jest suite. #2298 replaced these jobs with the layout described above.

## Reading the workflow table

- A `PR` or `release PR` label in a branch column refers to the **target** branch.
  The [CI start rule](../CONTRIBUTING.md#ci-start-rule) gates ordinary
  PR CI into `develop` on a clean Review 1 for the current head. A draft also needs the `ci` label. The Hub's
  automatic dispatch counts even though the event is `workflow_dispatch`.
  Include any automatic Code Quality jobs GitHub runs for the change.
- `PR after Review 1` shows the configured gate, not proof that a run started. The Hub reads
  `lifecycle.light_workflows` of `.github/pr-guard.json` ([#2267](https://github.com/DFXswiss/app/pull/2267)) only
  with a controller version that supports the key ([DFXswiss/agent#1683](https://github.com/DFXswiss/agent/pull/1683),
  which #2267 requires to be deployed first). Look for a `workflow_dispatch` run of the listed workflow on that PR's
  head created after its Review 1 comment. The `triggering_actor` of its first attempt names the account that started
  it; count a person's dispatch separately as manual. The Hub skips its dispatch when the head already has a run of
  that workflow created at or after its Review 1 comment, so such a run is no blocker. When a head that meets the
  conditions of [The gate](../CONTRIBUTING.md#the-gate) has no run of the listed workflow created since its Review 1
  comment, or the platform reports the guard configuration as unreadable, report it as a blocker of that head's light
  checks. A missing run adds no runner time.
- PR CI runs on pushes to `main` and on a dispatch; it has no `pull_request` trigger. A push to `develop` or `staging`
  starts only its deploy workflow ([DEV CI/CD](../.github/workflows/dev.yml), [STG CI/CD](../.github/workflows/stg.yml))
  and Auto Release PR, and the release PR it moves runs
  [Release source branch](../.github/workflows/release-source-branch.yml), which also checks edits, label changes and
  readiness, and fails when the merge has another tree than the head. The release PR shows the checks of the push run
  of its head (see [Default CI budget](../CONTRIBUTING.md#default-ci-budget)). A push to `staging` also starts the
  `release gate` run of the release PR into `main`. Updating a release PR alone does not deploy its target branch.
- The [release gate](../.github/workflows/release-gate-main.yml) judges `staging` → `main`. Its PR events,
  qualifying comments, scheduled sweep and selected completed workflows are separate from the step
  `Check the release gate` that the full PR CI run (`PR CI full`) runs in `Lint and Markdown format`. Default-branch triggers appear under `develop` even when they evaluate a release into `main`.
- A dash in a branch column means no automatic runner work for that branch. The six
  [heavy workflows](../CONTRIBUTING.md#tests-on-demand) run on demand. PRD and handbook deployment are disabled
  on GitHub. The seven cancellation workflows skip their only job and use no runner.
- `Ø mm:ss` is the [sample mean](../scripts/checks/ci-workflows.mjs) of active time per successful first attempt
  (up to 20 samples per workflow, cutoff 2026-12-17 19:39 UTC, before #2298). It counts overlapping successful job
  intervals once and omits gaps. Adding those means cannot establish budget compliance. Elapsed time includes waits
  for runners and differs from the runner time. The DEV run of 239daaf took 05:12 from creation to completion and
  consumed 04:48 of runner time in two jobs one after the other. The former DEV run of 58d6f85 took 08:03 and consumed
  09:52, because its jobs ran side by side.

## Reproduce the total

1. Identify the push by branch, SHA and time. Include every automatic follow-up, matching the PR number, head,
   base and event. A SHA alone can include unrelated comments and other branches. Count a shared run only once.
2. Fetch all pages of jobs for the first attempt of each automatic run. Count each job ID once. Include failures
   and time spent before cancellation. Queue time, skipped jobs and cancellations without a runner contribute zero.
   Report unfinished work as partial. List manual runs and retries (attempt 2 and later) separately.
3. Sum each assigned job's `completed_at - started_at` in seconds, including overlaps. Compare the sum with 600
   before rounding. The following read-only example uses the first attempts of the three runs of 239daaf.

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

The result is 337 runner-seconds. The same query over the five runs of the former process (50382539983,
50382539912, 50382539749, 50382546464 and 50382546604) gives 2,308.
