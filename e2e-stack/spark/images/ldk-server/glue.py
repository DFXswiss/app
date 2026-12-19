#!/usr/bin/env python3
"""Glue between upstream lightningdevkit/ldk-server (8163f4fe) and the public breez/ldk-node (branch ssp, 17f01bb5).

Reason: the Spark SSP (sspd of breez/spark-sdk) talks to a Lightning node through the protocol of the fork
breez/ldk-server, which is not public. The protocol files it vendors add four fields to upstream's; breez/ldk-node
already offers the data. These edits carry the four fields through upstream ldk-server and nothing else:
  - Bolt11ReceiveForHashRequest.min_final_cltv_expiry_delta -> ldk-node's receive_for_hash / receive_variable_amount_for_hash
  - events.PaymentClaimable.claimable_amount_msat          <- ldk-node's Event::PaymentClaimable
  - types.Bolt11.claim_deadline, claimable_amount_msat     <- ldk-node's PaymentKind::Bolt11
and one edit for the fork's PaymentSendingFailed error code (below).
Not carried over (they live in the non-public fork): paying an invoice the node issued itself through the server's
own checks, refusing an invoice whose payment the node still tracks.
"""
import sys

ROOT = sys.argv[1]


def edit(path, pairs):
    with open(f"{ROOT}/{path}", encoding="utf-8") as handle:
        text = handle.read()
    for old, new in pairs:
        assert text.count(old) == 1, (path, old[:60], text.count(old))
        text = text.replace(old, new)
    with open(f"{ROOT}/{path}", "w", encoding="utf-8") as handle:
        handle.write(text)


edit(
    "ldk-server-cli/src/main.rs",
    [("\t\t\t\tamount_msat,\n\t\t\t\tpayment_hash,\n\t\t\t};", "\t\t\t\tamount_msat,\n\t\t\t\tpayment_hash,\n\t\t\t\tmin_final_cltv_expiry_delta: None,\n\t\t\t};")],
)

edit(
    "ldk-server/src/api/bolt11_receive_for_hash.rs",
    [
        (
            "\tlet invoice = match request.amount_msat {",
            "\tlet min_final_cltv_expiry_delta = match request.min_final_cltv_expiry_delta {\n"
            "\t\tSome(delta) => Some(u16::try_from(delta).map_err(|_| {\n"
            "\t\t\tLdkServerError::new(\n"
            "\t\t\t\tInvalidRequestError,\n"
            "\t\t\t\t\"min_final_cltv_expiry_delta must fit in a u16.\".to_string(),\n"
            "\t\t\t)\n"
            "\t\t})?),\n"
            "\t\tNone => None,\n"
            "\t};\n\n"
            "\tlet invoice = match request.amount_msat {",
        ),
        (
            "\t\t\trequest.expiry_secs,\n\t\t\tpayment_hash,\n\t\t)?,\n\t\tNone =>",
            "\t\t\trequest.expiry_secs,\n\t\t\tpayment_hash,\n\t\t\tmin_final_cltv_expiry_delta,\n\t\t)?,\n\t\tNone =>",
        ),
        (
            "\t\t\t&description,\n\t\t\trequest.expiry_secs,\n\t\t\tpayment_hash,\n\t\t)?,\n\t};",
            "\t\t\t&description,\n\t\t\trequest.expiry_secs,\n\t\t\tpayment_hash,\n\t\t\tmin_final_cltv_expiry_delta,\n\t\t)?,\n\t};",
        ),
    ],
)

edit(
    "ldk-server/src/util/proto_adapter.rs",
    [
        (
            "\t\tPaymentKind::Bolt11 { hash, preimage, secret, counterparty_skimmed_fee_msat } => {",
            "\t\tPaymentKind::Bolt11 {\n\t\t\thash,\n\t\t\tpreimage,\n\t\t\tsecret,\n\t\t\tcounterparty_skimmed_fee_msat,\n"
            "\t\t\tclaim_deadline,\n\t\t\tclaimable_amount_msat,\n\t\t} => {",
        ),
        (
            "\t\t\t\t\tsecret: secret.map(|s| Bytes::copy_from_slice(&s.0)),\n\t\t\t\t\tcounterparty_skimmed_fee_msat,\n\t\t\t\t})),",
            "\t\t\t\t\tsecret: secret.map(|s| Bytes::copy_from_slice(&s.0)),\n\t\t\t\t\tcounterparty_skimmed_fee_msat,\n"
            "\t\t\t\t\tclaim_deadline,\n\t\t\t\t\tclaimable_amount_msat,\n\t\t\t\t})),",
        ),
    ],
)

edit(
    "ldk-server/src/main.rs",
    [
        (
            "\tpayment_ref: &Payment, custom_records: &[CustomTlvRecord], claim_deadline: Option<u32>,\n) -> events::PaymentClaimable {",
            "\tpayment_ref: &Payment, custom_records: &[CustomTlvRecord], claim_deadline: Option<u32>,\n"
            "\tclaimable_amount_msat: u64,\n) -> events::PaymentClaimable {",
        ),
        ("\t\tclaim_deadline,\n\t}\n}", "\t\tclaim_deadline,\n\t\tclaimable_amount_msat,\n\t}\n}"),
        (
            "\t\t\t\t\t\tEvent::PaymentClaimable { payment_id, custom_records, claim_deadline, .. } => {",
            "\t\t\t\t\t\tEvent::PaymentClaimable {\n\t\t\t\t\t\t\tpayment_id,\n\t\t\t\t\t\t\tcustom_records,\n"
            "\t\t\t\t\t\t\tclaim_deadline,\n\t\t\t\t\t\t\tclaimable_amount_msat,\n\t\t\t\t\t\t\t..\n\t\t\t\t\t\t} => {",
        ),
        (
            "build_payment_claimable_proto(payment_ref, &custom_records, claim_deadline),",
            "build_payment_claimable_proto(\n\t\t\t\t\t\t\t\t\t\t\tpayment_ref,\n\t\t\t\t\t\t\t\t\t\t\t&custom_records,\n"
            "\t\t\t\t\t\t\t\t\t\t\tclaim_deadline,\n\t\t\t\t\t\t\t\t\t\t\tclaimable_amount_msat,\n\t\t\t\t\t\t\t\t\t\t),",
        ),
        (
            "build_payment_claimable_proto(&payment, &records, None);",
            "build_payment_claimable_proto(&payment, &records, None, 0);",
        ),
    ],
)
# The PaymentSendingFailed error code of the fork: sspd fails a Lightning send and hands the user's leaves back
# (`return_stuck_transfer`) only when the node answers a payment it could not send with grpc ABORTED
# (sspd/src/lightning/ldk.rs, GRPC_STATUS_ABORTED). Upstream answers ldk-node's PaymentSendingFailed as any
# LightningError, FAILED_PRECONDITION, and sspd then retries the payment for as long as it runs: a payment that cannot
# be sent kept the user's leaves at the SSP for good. ldk-node's text of that error is the only thing that tells it
# apart here.
edit(
    "ldk-server/src/service.rs",
    [
        (
            "\t\tLdkServerErrorCode::LightningError => GRPC_STATUS_FAILED_PRECONDITION,\n",
            "\t\tLdkServerErrorCode::LightningError if e.message == \"Failed to send the given payment.\" => 10,\n"
            "\t\tLdkServerErrorCode::LightningError => GRPC_STATUS_FAILED_PRECONDITION,\n",
        ),
    ],
)
print("glue applied")
