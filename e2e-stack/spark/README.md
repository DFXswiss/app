# The local Spark network of the harness

Lightning and Spark of the passkey wallet get their real test in this harness against a Spark network of its own:
three Spark operators, a Spark service provider (SSP) with its Lightning node, a second Lightning node (Alice) with a
channel to it, and the local third-party LNURL servers on Alice's node. The browser drives the loc build on
`http://localhost:3001`; its requests go through front-api to wallet-api, whose sync service runs the Breez SDK against
these operators and this SSP. Nothing leaves the `sandbox` network: no hosted faucet, no Breez or Lightspark service, no
hosted regtest, no mainnet, no funds. Every key is a fixed regtest key of breez/spark-sdk's local environment.

## Running it

```bash
E2E_SPARK=1 npm run e2e:stack -- --project=spark
```

`E2E_SPARK=1` is the only switch. With it `scripts/lib.sh` joins `compose.spark.yml`, and `scripts/up.sh` runs the
steps of `scripts/spark.sh`: it builds the images of the network (`scripts/build-images.sh`; layer cache after the
first build), reads the network's keys out of the tools image into `.env.generated`, starts the network next to the rest
of the stack, checks that wallet-api offers it (below) and waits until it can serve a wallet. Without `E2E_SPARK=1`
none of this runs: the default harness starts no Spark service and has no project `spark`, and the project `chromium`
ignores `specs/spark-lightning.spec.ts`.

On a machine with 16 GiB set `COMPOSE_BAKE=false COMPOSE_PARALLEL_LIMIT=1`: two React builds at once (STG and DEV) were
ended by the kernel for lack of memory there, independent of the Spark network.

## What wallet-api has to offer

The app shows Spark exactly when wallet-api's config has the spark family on (it has no switch of its own). The cases
need, in `GET /v1/wallet/config` of the loc wallet-api: `families.spark` true, `features.destinationCheck` true,
`sparkNetwork` `regtest`, and the SSP and operators of this network as `sparkLocalSsp` and `sparkLocalOperators`
(which the device takes only in a loc build on regtest, `@dfx.swiss/wallet` `sparkLocalSspOf` and
`sparkLocalOperatorsOf`). The sync service must build its SDK instances on regtest with the operators and the SSP of
`SPARK_CONFIG_FILE` (written by `spark-init`). `compose.spark.yml` sets the variables of that interface (`SPARK_NETWORK`,
`SPARK_CONFIG_FILE`, `SPARK_LOCAL_SSP_IDENTITY_PUBLIC_KEY`, `SPARK_LOCAL_OPERATORS`, `LNURL_LOCAL_ORIGINS`);
`scripts/spark.sh` stops the run before any case, with the reason, when the config lacks any of them.

## The services (`compose.spark.yml`)

| Service                                                        | What it is                                                                                   |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `spark-so-0`, `spark-so-1`, `spark-so-2`                       | three Spark operators with their FROST signers (threshold 2)                                 |
| `spark-postgres`, `spark-migrations-0..2`                      | the operators' and the SSP's databases and the operators' schema                             |
| `spark-sspd`                                                   | the Spark service provider                                                                   |
| `spark-ldk-ssp`, `spark-ldk-alice`                             | the SSP's Lightning node and Alice's                                                         |
| `spark-init`, `spark-miner`, `spark-lightning`, `spark-funder` | certificates and configuration, a block every 5 s, Alice's channel, the SSP's funds and pool |
| `spark-proxy`                                                  | plain HTTP in front of the operators (TLS only) and the SSP, for the SDK of `wallet-sync`    |
| `spark-alice`                                                  | Alice's control service, and the local third-party LNURL servers (`images/alice`)            |
| `wallet-spark-db`                                              | the Breez SDK's state of `wallet-sync` (`SPARK_STORAGE`), a database of its own              |

Changed for the run: `bitcoind` gets `-txindex`, ZMQ and a second RPC login (the operators' configuration names it);
the harness's one regtest chain is the chain of the network. `tls-edge` answers `merchant.e2e.test`,
`thirdparty.e2e.test` and `nocors.thirdparty.e2e.test` with the run's certificate and passes them to Alice's control
service; the browser of the cases maps the three names onto tls-edge, so its own CORS check decides what the app reads.

## Images and their sources

| Image                                                        | Source (pinned in `scripts/pins.sh` and as the Dockerfile's defaults)                        | Patch and reason                                                                                     |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `dfx-e2e-spark-so`                                           | `breez/spark` `b54845c6`, entry point and config of `breez/spark-sdk` `7b612422`             | `patches/spark-so-query-nodes-unknown-status.patch`: SDK 0.28.3 names a node status this lacks       |
| `dfx-e2e-spark-migrations`                                   | `breez/spark` `b54845c6` on `arigaio/atlas:0.36.0`                                           | none                                                                                                 |
| `dfx-e2e-spark-sspd`                                         | `breez/spark-sdk` `7b612422` (`sspd`, `ssp-cli`)                                             | `patches/sspd-silent-payment-proof.patch` (Breez's own later commit `ce29ca045`): SDK 0.28.3 asks it |
| `dfx-e2e-spark-ldk`                                          | `lightningdevkit/ldk-server` `8163f4fe` with `breez/ldk-node` `17f01bb5`                     | `images/ldk-server/glue.py`: the protocol fields the SSP needs (breez/spark-sdk pins a private fork) |
| `dfx-e2e-spark-tools`                                        | `regtest/local/scripts` and `.env` of `breez/spark-sdk` `7b612422`, the CLIs of sspd and ldk | none                                                                                                 |
| `spark-postgres`, `spark-proxy`, `spark-alice`, the stations | this directory (`images/`)                                                                   | none                                                                                                 |

## The cases (`specs/spark-lightning.spec.ts`, project `spark`)

1. Receive by a Lightning invoice in sats and one in CHF: QR code, amount, expiry, Copy; Alice pays and the screen says
   paid by itself; the Lightning balance in sats and CHF; both payments stored and listed in the Lightning history.
2. Send by a QR code rendered as an image and played as the camera: a BOLT11 invoice of Alice, the Lightning address
   `shop@merchant.e2e.test` and a plain LNURL-pay of the local third-party server (the device fetches the invoice
   itself), BIP-21 with `lightning=`, the Spark address of a second wallet (its balance grows by exactly the amount); a
   plain Bitcoin address is labelled "Bitcoin (on-chain)". Each payment is checked where it arrived.
3. The passkey confirmation of a Lightning send (wallet-api's `transactionPasskeyConfirmation`): the right passkey
   pays (one assertion, one confirmation, one signature); another key under the same credential is refused by
   wallet-api, nothing is signed or published, Alice gets nothing.
4. An e-mail account (no passkey on the device) confirms its Lightning send with its wallet password.
5. Unfinished payments: a payment started and left at its offer is taken up after a reload with the record this device
   holds; without that record (every trace of the site removed but the passkey) its row can only be declined.
6. Refusals: an expired invoice, an LNURL over plain http of a host the wallet does not pay (the browser never asks
   it), a payment link of the local DFX API that offers Ethereum only (`noLightning`), and a Lightning address of a
   third-party server without CORS (the server answers, the browser keeps the answer from the app). None of them leaves
   a send in wallet-api.

## What does not run in CI

- A payment link of the local DFX API paid over Lightning (OpenCryptoPay to `Completed`): the DFX API issues the
  invoice of a payment link with its own Spark wallet, whose SDK is pinned to mainnet; locally it cannot issue one. It
  needs a change of the DFX API: on `loc` only, its `LightningClient` takes the invoices from a Lightning node of the
  harness (create an invoice with a description hash, read its state and its unpaid invoice) and the jobs `PayIn` and
  `PayInRegistration` book the paid one. Case 6 runs the pay request of a link (no invoice needed).
- Lightning between two wallets of the same SSP: the SSP would pay its own node, which the local Lightning node cannot
  do. The Spark address between two wallets runs (case 2).
- A real passkey provider and a real phone camera: Chromium's virtual authenticator (with PRF) and its fake capture
  device stand in for them; the ceremonies and the decoding of the frames are real.
- Mainnet, real funds, Breez's hosted services and Lightspark's hosted regtest: never reached from this harness.
- The own Lightning address of a wallet: its wallet-api side is not offered in loc.
