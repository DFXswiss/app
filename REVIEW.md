# Review

Reviews of pull requests in this repository follow A38, the central quality rules of DFX: see
[docs/a38.md in DFXswiss/agent](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md). This file adds only the
review rules below.

## Every page and every API call within 100 ms

See [CONTRIBUTING.md](CONTRIBUTING.md#every-page-and-every-api-call-within-100-ms).

- A pull request that adds or changes a page, or an API call the app makes, without figures that show it holds the
  100 ms rule (and 50 ms for a request a page waits for) at a volume like production's is a defect; figures from an
  empty or small database are no proof.
- A page that waits for one request before it starts the next, or requests its code after its data, is a defect.
- A higher bound, an exemption not decided by the owner, or a slow request explained with the test machine is a
  defect.

## Switching a feature on or off is a one-line change

See [CONTRIBUTING.md](CONTRIBUTING.md#switching-a-feature-on-or-off-is-a-one-line-change). The configuration files are
`src/config/features/<env>.json`.

- An activation or deactivation pull request that changes more than the switch line of each environment it switches is
  a defect.
- A test that pins the shipped value of a real switch is a defect.
