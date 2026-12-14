# Review

Reviews of pull requests in this repository follow A38, the central quality rules of DFX: see
[docs/a38.md in DFXswiss/agent](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md). This file adds only the
review rule below.

## Switching a feature on or off is a one-line change

See [CONTRIBUTING.md](CONTRIBUTING.md#switching-a-feature-on-or-off-is-a-one-line-change). The configuration files are
`src/config/features/<env>.json`.

- An activation or deactivation pull request that changes more than the switch line of each environment it switches is
  a defect.
- A test that pins the shipped value of a real switch is a defect.
