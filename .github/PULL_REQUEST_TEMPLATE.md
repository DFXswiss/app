**EN:** <!-- what the change does, in plain sentences, at most four -->

**DE:** <!-- the same in natural German, at most four sentences -->

## Production impact

<!-- Answer every line. "None" needs a one-line reason (e.g. "None – test-only change"). -->

- **User flows and screens:** <!-- which flows and screens change -->
- **Customers and partners notice:** <!-- what end users, integrators or widget partners will see or have to adapt -->
- **Events:** <!-- how each event this change concerns reaches the user in under one second (source, stream), or "none – …"; never a cron job, a timer or a polling loop (CONTRIBUTING.md, "Hard rule: every event reaches the user in under one second, event-based") -->
- **Requires:** <!-- package release this change needs; never a backend pull request or API version: the app follows what the API signals (CONTRIBUTING.md, "No app pull request waits for the backend") -->
- **Deploy concerns:** <!-- config, feature flags, rollback; never an order relative to the backend -->
- **Action after merge:** <!-- who has to act, e.g. text approval by the product owner -->

## Depends on / conflicts with

<!-- Answer every line. "None" needs a one-line reason. -->

- **Companion PRs:** <!-- backend, packages, other front-ends, for information only: none of them waits for another -->
- **PRs touching the same files:** <!-- open PRs that may conflict -->
- **Merge order:** <!-- only among pull requests of this repository, e.g. "none – independent of every open PR"; never after a backend pull request or deployment -->
