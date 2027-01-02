| Workflow                                                                                  | PR                   | develop      | staging              | main             |
| ----------------------------------------------------------------------------------------- | -------------------- | ------------ | -------------------- | ---------------- |
| [PR CI](../.github/workflows/pr.yml)                                                      | 6.6 min              | 5.9 min      | –                    | not measured     |
| Code Quality (GitHub-managed)                                                             | not measured         | –            | –                    | –                |
| [DEV CI/CD](../.github/workflows/dev.yml)                                                 | –                    | 5.8 min      | –                    | –                |
| [STG CI/CD](../.github/workflows/stg.yml)                                                 | –                    | –            | not measured         | –                |
| [Auto Release PR](../.github/workflows/auto-release-pr.yaml)                              | –                    | 0.7 min      | not measured         | –                |
| [Release source branch](../.github/workflows/release-source-branch.yml) (release PR only) | –                    | –            | 0.8 min              | not measured     |
| [release gate](../.github/workflows/release-gate-main.yml) (release PR into main only)    | –                    | –            | –                    | not measured     |
| **Total**                                                                                 | **at least 6.6 min** | **12.4 min** | **at least 0.8 min** | **not measured** |

Not started by themselves: [PRD CI/CD](../.github/workflows/prd.yml) (disabled on GitHub), [Handbook Deploy](../.github/workflows/handbook-deploy.yaml) (disabled on GitHub), [cancel light PR CI](../.github/workflows/light-cancel-pr-ci.yml) (every job skipped, no runner).
