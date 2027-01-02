// passkey-host names the relying parties of the package; the texts read here need nothing else of it.
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

import {
  confirmationRefused,
  ENDED_FEE_TOO_LOW_NOTE,
  ENDED_INPUTS_SPENT_NOTE,
  ENDED_SUPERSEDED_NOTE,
  endedNote,
  PAYMENT_MAY_HAVE_BEEN_SENT,
  PAYMENT_REFUSED,
  checkedSubmit,
  keptPaymentTxid,
  paymentAlreadyOut,
  paymentCause,
  paymentFailure,
  paymentRefusal,
  paymentSettled,
  prepareEnded,
  provenUnsent,
  refusalDetail,
  retryKeptPayment,
  sendEnded,
  sendFailureText,
  sentNotFinal,
  submitFailureCode,
  unknownOutcome,
  walletAnswerText,
} from '../components/home/wallet/passkey-submit';
import {
  PASSKEY_ERROR_ALREADY_SENT,
  PASSKEY_ERROR_FALLBACK,
  PASSKEY_ERROR_PREPARE_ENDED,
  PASSKEY_ERROR_REFUSED_AFTER_SENT,
  PASSKEY_ERROR_SIGN_CHECK_REFUSED,
} from '../components/home/wallet/passkey-error-text';

// A BitcoinSubmitError of the package: its code, and wallet-api's refusal when wallet-api sent one.
function submitError(code: string, refusal?: unknown): Error {
  return Object.assign(new Error('submit failed'), { code, ...(refusal === undefined ? {} : { refusal }) });
}

// The ApiException of a refused prepare or outcome request, with the fields wallet-api's catalog adds.
function apiAnswer(fields: Record<string, unknown>): Error {
  return Object.assign(new Error(String(fields.code ?? 'x')), { statusCode: 422, ...fields });
}

describe('passkey submit failure', () => {
  it('reads the two documented submit codes and nothing else', () => {
    expect(submitFailureCode(submitError('submit-unknown'))).toBe('submit-unknown');
    expect(submitFailureCode(submitError('submit-refused'))).toBe('submit-refused');
    expect(submitFailureCode(submitError('txid-mismatch'))).toBeUndefined();
    expect(submitFailureCode(new Error('Broadcast failed'))).toBeUndefined();
    expect(submitFailureCode({ code: 404 })).toBeUndefined();
    expect(submitFailureCode(null)).toBeUndefined();
    expect(submitFailureCode(undefined)).toBeUndefined();
    expect(submitFailureCode('submit-unknown')).toBeUndefined();
  });

  // Several sends can hold one signed payment: what a failure of one of them says of the payment itself.
  it.each<[string, unknown, 'over' | 'unsent' | undefined]>([
    ['PrepareExpired', submitError('submit-refused', { code: 'PrepareExpired' }), 'over'],
    ['PaymentCancelled', submitError('submit-refused', { code: 'PaymentCancelled' }), 'over'],
    ['a cause alone', Object.assign(submitError('submit-refused'), { cause: { code: 'PrepareNotFound' } }), 'over'],
    [
      'a refusal for now',
      submitError('submit-refused', { code: 'PaymentUnresolved', userMessage: 'Later.', retryable: true }),
      'unsent',
    ],
    ['a refusal outside the catalog', submitError('submit-refused'), 'unsent'],
    [
      'a refused confirmation',
      submitError('submit-refused', {
        code: 'TransactionConfirmationInvalid',
        userMessage: 'Confirm.',
        retryable: false,
      }),
      'unsent',
    ],
    [
      'another final refusal',
      submitError('submit-refused', { code: 'Unknown', userMessage: 'No.', retryable: false }),
      undefined,
    ],
    ['an unknown outcome', submitError('submit-unknown', { code: 'PrepareExpired' }), undefined],
    ['an end before the submit', submitError('sign-check-refused'), 'unsent'],
    ['a payment that ended before this submit', submitError('PrepareExpired'), 'unsent'],
  ])('reads what a failure proves of a payment several tabs hold: %s', (_name, error, proof) => {
    expect(provenUnsent(error)).toBe(proof);
  });

  it('names a signed payment that may have been sent, with what a submit of it needs', () => {
    const signed = { prepared: 'prepared', signed: 'signed' };
    const cause = new Error('refused');
    const error = unknownOutcome(signed, cause);
    expect(error).toMatchObject({ ...signed, code: 'submit-unknown', message: PAYMENT_MAY_HAVE_BEEN_SENT, cause });
    expect(error).not.toHaveProperty('confirmation');
    expect(paymentFailure(error)).toEqual({ text: PAYMENT_MAY_HAVE_BEEN_SENT, retry: true });
  });

  it("names the reason of a refused submit by the text of wallet-api's code, never its raw message", () => {
    const refused = (cause: unknown) => Object.assign(new Error('wallet-api refused the transaction'), { cause });
    const coded = (code: string, statusCode: number) => Object.assign(new Error(code), { statusCode, code });
    expect(refusalDetail(refused(coded('PrepareExpired', 410)))).toBe(
      'This payment can no longer be sent. Nothing was sent. Please start it again.',
    );
    expect(refusalDetail(refused(coded('TransactionInvalid', 400)))).toBeUndefined();
    expect(refusalDetail(refused(new Error('PrepareExpired')))).toBeUndefined();
    expect(refusalDetail(refused(new Error('  ')))).toBeUndefined();
    expect(refusalDetail(refused('PrepareExpired'))).toBeUndefined();
    expect(refusalDetail(new Error('no cause'))).toBeUndefined();
    expect(refusalDetail(null)).toBeUndefined();
    expect(refusalDetail('refused')).toBeUndefined();
  });

  it("names the cause of a failure before signing: wallet-api's sentence, else the text of the code, else nothing", () => {
    expect(paymentCause(apiAnswer({ code: 'AmountInvalid', userMessage: 'Bad amount.', retryable: false }))).toBe(
      'Bad amount.',
    );
    expect(paymentCause(Object.assign(new Error('x'), { code: 'prepare-expired' }))).toBe(PASSKEY_ERROR_PREPARE_ENDED);
    expect(paymentCause(Object.assign(new Error('x'), { code: 'sign-check-refused' }))).toBe(
      PASSKEY_ERROR_SIGN_CHECK_REFUSED,
    );
    expect(paymentCause(new Error('boom'))).toBeUndefined();
  });

  // The one rule that lets a page prepare a payment again: nothing was sent and the prepared payment is over.
  it.each(['PrepareExpired', 'PrepareNotFound', 'prepare-expired'])(
    'reads %s as the end of a prepared payment, before the signature and as the refusal of its submit',
    (code) => {
      // Whatever reason wallet-api gives with it, also one this app does not know, and without any (an older wallet-api).
      expect(prepareEnded(apiAnswer({ statusCode: 410, code }))).toBe(true);
      expect(prepareEnded(apiAnswer({ statusCode: 410, code, cause: 'something-new' }))).toBe(true);
      expect(prepareEnded(submitError('submit-refused', { code, userMessage: 'x', retryable: false }))).toBe(true);
      expect(prepareEnded(Object.assign(submitError('submit-refused'), { cause: apiAnswer({ code }) }))).toBe(true);
      // A confirmation with a hardware key that failed wraps the reason.
      expect(prepareEnded({ code: 'confirmation-failed', cause: { code } })).toBe(true);
    },
  );

  // DFXswiss/packages#451 reports the end of the quote of a payment request as prepare-expired, with the refusal inside.
  it('never prepares a payment request again whose quote ended', () => {
    const refusal = { statusCode: 410, code: 'OpenCryptoPayExpired', userMessage: 'x', retryable: false };
    for (const error of [
      Object.assign(new Error('x'), { code: 'prepare-expired', cause: apiAnswer(refusal) }),
      Object.assign(new Error('x'), { code: 'prepare-expired', refusal }),
      submitError('submit-refused', refusal),
      apiAnswer(refusal),
    ]) {
      expect(prepareEnded(error)).toBe(false);
      expect(sendEnded(error)).toBe(false);
    }
  });

  it('never reads an unknown outcome or another failure as the end of a prepared payment', () => {
    for (const code of ['PrepareExpired', 'PrepareNotFound']) {
      expect(prepareEnded(submitError('submit-unknown', { code, userMessage: 'x', retryable: false }))).toBe(false);
      expect(prepareEnded(Object.assign(submitError('submit-unknown'), { cause: apiAnswer({ code }) }))).toBe(false);
      // The code under an error of another kind decides nothing.
      expect(prepareEnded({ code: 'submit-lost', cause: { code } })).toBe(false);
    }
    expect(prepareEnded(submitError('submit-refused', { code: 'BroadcastRejected' }))).toBe(false);
    expect(prepareEnded(submitError('submit-refused'))).toBe(false);
    expect(prepareEnded({ code: 'confirmation-failed', cause: null })).toBe(false);
    expect(prepareEnded({ code: 'prepare-changed' })).toBe(false);
    expect(prepareEnded({ code: 410 })).toBe(false);
    expect(prepareEnded(new Error('PrepareExpired'))).toBe(false);
    for (const none of [undefined, null, 'PrepareExpired']) expect(prepareEnded(none)).toBe(false);
  });

  it.each<[string | undefined, string | undefined]>([
    ['superseded', ENDED_SUPERSEDED_NOTE],
    ['inputsSpent', ENDED_INPUTS_SPENT_NOTE],
    ['feeTooLow', ENDED_FEE_TOO_LOW_NOTE],
    ['released', undefined],
    ['constructor', undefined],
    [undefined, undefined],
  ])('names what ended the payment by the reason %s, wherever the refusal carries it', (reason, note) => {
    const answer = apiAnswer({ statusCode: 410, code: 'PrepareExpired', reason });
    // wallet-api's answer itself, the package's own error around it, the refusal of a submit and a failed confirmation.
    for (const error of [
      answer,
      Object.assign(new Error('x'), { code: 'prepare-expired', cause: answer }),
      submitError('submit-refused', { code: 'PrepareExpired', userMessage: 'x', retryable: false, reason }),
      Object.assign(submitError('submit-refused'), { cause: answer }),
      { code: 'confirmation-failed', cause: answer },
    ]) {
      expect(prepareEnded(error)).toBe(true);
      expect(endedNote(error)).toBe(note);
    }
  });

  it('names no cause for an error without fields', () => {
    for (const none of [undefined, null, 'superseded', { reason: 5 }, { cause: null, refusal: null }]) {
      expect(endedNote(none)).toBeUndefined();
    }
  });

  it.each(['feeTooLow', 'inputsSpent'])('reads the refusal %s as the end only for the first submit', (ended) => {
    const rejected = (code: string, reason?: string) =>
      submitError(code, { code: 'BroadcastRejected', userMessage: 'x', retryable: false, reason });
    expect(sendEnded(rejected('submit-refused', ended))).toBe(true);
    // Try again reads prepareEnded: the network may have had the payment before.
    expect(prepareEnded(rejected('submit-refused', ended))).toBe(false);
    // Any other refusal of the node, and an unknown outcome.
    expect(sendEnded(rejected('submit-refused'))).toBe(false);
    expect(sendEnded(rejected('submit-refused', 'something-new'))).toBe(false);
    expect(sendEnded(rejected('submit-unknown', ended))).toBe(false);
    expect(sendEnded(apiAnswer({ statusCode: 410, code: 'PrepareExpired' }))).toBe(true);
  });

  it('never reads an earlier payment that is still being sent as the end of this one', () => {
    const unresolved = { statusCode: 409, code: 'PaymentUnresolved', userMessage: 'Wait.', retryable: true };
    for (const error of [apiAnswer(unresolved), submitError('submit-refused', unresolved)]) {
      expect(sendEnded(error)).toBe(false);
      expect(prepareEnded(error)).toBe(false);
    }
  });

  // An address of the payment is not synced (DFXswiss/wallet-api#430): nothing was queued and the payment is not over.
  it.each<[string, boolean, string]>([
    ['AccountSyncPending', true, 'Your wallet is still being synchronised. Please try again in a few seconds.'],
    ['TooManyAddresses', false, 'This wallet has asked for too many addresses. Please try again in a few days.'],
  ])('never prepares again for %s, and offers the signed payment again only when it passes', (code, retry, text) => {
    const refusal = { statusCode: 409, code, userMessage: text, retryable: retry };
    const refused = submitError('submit-refused', refusal);
    for (const error of [apiAnswer(refusal), refused, { code: 'confirmation-failed', cause: apiAnswer(refusal) }]) {
      expect(sendEnded(error)).toBe(false);
      expect(prepareEnded(error)).toBe(false);
    }
    expect(paymentFailure(refused)).toEqual({ text, retry });
    expect(sendFailureText(apiAnswer(refusal))).toBe(text);
  });

  // The transaction of the payment is out, or was cancelled in a block (DFXswiss/wallet-api#430): final, and a new payment
  // could pay twice.
  it.each<[string, boolean, boolean, string]>([
    ['PaymentSpedUp', true, true, 'Another version of this payment takes its place.'],
    ['PrepareAlreadySubmitted', true, true, 'This payment was already submitted.'],
    ['PaymentCancelled', false, true, 'This payment was cancelled. The coins are back in your wallet.'],
    ['BroadcastRejected', false, false, 'The Bitcoin network refused this payment.'],
  ])('never prepares again after %s and offers no Try again', (code, out, settled, text) => {
    const refusal = { statusCode: 409, code, userMessage: text, retryable: false };
    const refused = submitError('submit-refused', refusal);
    for (const error of [
      apiAnswer(refusal),
      refused,
      Object.assign(submitError('submit-refused'), { cause: apiAnswer(refusal) }),
      { code: 'confirmation-failed', cause: apiAnswer(refusal) },
    ]) {
      expect(paymentAlreadyOut(error)).toBe(out);
      expect(paymentSettled(error)).toBe(settled);
      expect(sendEnded(error)).toBe(false);
      expect(prepareEnded(error)).toBe(false);
    }
    expect(paymentFailure(refused)).toEqual({ text, retry: false });
    expect(sendFailureText(apiAnswer(refusal))).toBe(text);
    // An unknown outcome says neither.
    expect(paymentAlreadyOut(submitError('submit-unknown', refusal))).toBe(false);
    for (const none of [undefined, null, code]) expect(paymentSettled(none)).toBe(false);
  });

  // The prepare built exactly a transaction that was sent already (DFXswiss/wallet-api#430): out as well, unlike the same
  // code while another payment is still being sent.
  it('reads PaymentUnresolved with the reason alreadySent as a payment that is out', () => {
    const refusal = { statusCode: 409, code: 'PaymentUnresolved', userMessage: 'Already sent.', retryable: false };
    const sent = { ...refusal, reason: 'alreadySent' };
    for (const error of [apiAnswer(sent), { code: 'confirmation-failed', cause: apiAnswer(sent) }]) {
      expect(paymentAlreadyOut(error)).toBe(true);
      expect(sendEnded(error)).toBe(false);
      expect(prepareEnded(error)).toBe(false);
    }
    expect(paymentFailure(apiAnswer(sent))).toEqual({ text: 'Already sent.', retry: false });
    // Without wallet-api's sentence the app's own text is the same sentence.
    expect(paymentCause(apiAnswer({ code: 'PaymentUnresolved', reason: 'alreadySent' }))).toBe(
      PASSKEY_ERROR_ALREADY_SENT,
    );
    for (const reason of [undefined, 'something-new']) {
      expect(paymentAlreadyOut(apiAnswer({ ...refusal, reason }))).toBe(false);
    }
    expect(paymentAlreadyOut(submitError('submit-unknown', sent))).toBe(false);
  });

  // The network had taken the payment and now refuses it (DFXswiss/wallet-api#430): it may still be confirmed, unlike the
  // same code for a payment that was never sent.
  it('reads BroadcastRejected with the reason refusedAfterSent as a payment that may be out', () => {
    const refusal = { statusCode: 422, code: 'BroadcastRejected', userMessage: 'Refused now.', retryable: false };
    const sent = { ...refusal, reason: 'refusedAfterSent' };
    const refused = submitError('submit-refused', sent);
    for (const error of [
      apiAnswer(sent),
      refused,
      Object.assign(submitError('submit-refused'), { cause: apiAnswer(sent) }),
      { code: 'confirmation-failed', cause: apiAnswer(sent) },
    ]) {
      expect(paymentAlreadyOut(error)).toBe(true);
      expect(paymentSettled(error)).toBe(true);
      expect(sendEnded(error)).toBe(false);
      expect(prepareEnded(error)).toBe(false);
      expect(endedNote(error)).toBeUndefined();
    }
    expect(paymentFailure(refused)).toEqual({ text: 'Refused now.', retry: false });
    // Without wallet-api's sentence the app's own text is the same sentence, never that nothing was sent.
    const bare = apiAnswer({ code: 'BroadcastRejected', reason: 'refusedAfterSent' });
    expect(paymentCause(bare)).toBe(PASSKEY_ERROR_REFUSED_AFTER_SENT);
    expect(refusalDetail(Object.assign(submitError('submit-refused'), { cause: bare }))).toBe(
      PASSKEY_ERROR_REFUSED_AFTER_SENT,
    );
    for (const reason of [undefined, 'alreadySent', 'feeTooLow', 'inputsSpent', 'something-new']) {
      expect(paymentAlreadyOut(submitError('submit-refused', { ...refusal, reason }))).toBe(false);
    }
    expect(paymentAlreadyOut(submitError('submit-unknown', sent))).toBe(false);
  });

  // 503 ChainSyncStale (DFXswiss/wallet-api#430): the package repeats the submit, then keeps the answer only as the cause.
  it("shows wallet-api's sentence for a submit that stopped at stale chain data, and offers the same payment again", () => {
    const text = 'The Bitcoin network data is not up to date. Please try again in a few seconds.';
    const stale = { statusCode: 503, code: 'ChainSyncStale', userMessage: text, retryable: true };
    const unknown = (cause: unknown) => Object.assign(submitError('submit-unknown'), { cause });
    expect(paymentFailure(unknown(apiAnswer(stale)))).toEqual({ text, retry: true });
    expect(sendEnded(unknown(apiAnswer(stale)))).toBe(false);
    // Any other last answer, and one without the sentence, leaves the outcome open.
    for (const cause of [
      apiAnswer({ ...stale, code: 'SpendLockBusy' }),
      apiAnswer({ statusCode: 503, code: 'ChainSyncStale' }),
      null,
      new Error('offline'),
    ]) {
      expect(paymentFailure(unknown(cause))).toEqual({ text: PAYMENT_MAY_HAVE_BEEN_SENT, retry: true });
    }
  });

  it("reads wallet-api's refusal from a submit error or from a refused request, only with both fields", () => {
    const refusal = { statusCode: 409, code: 'PaymentUnresolved', userMessage: 'Wait.', retryable: true };
    expect(paymentRefusal(submitError('submit-refused', refusal))).toEqual({ userMessage: 'Wait.', retryable: true });
    expect(paymentRefusal(apiAnswer({ code: 'AmountInvalid', userMessage: 'Bad amount.', retryable: false }))).toEqual({
      userMessage: 'Bad amount.',
      retryable: false,
    });
    expect(paymentRefusal(apiAnswer({ code: 'SessionInvalid' }))).toBeUndefined();
    expect(paymentRefusal(apiAnswer({ userMessage: 'x' }))).toBeUndefined();
    expect(paymentRefusal(apiAnswer({ userMessage: '  ', retryable: true }))).toBeUndefined();
    expect(paymentRefusal(submitError('submit-refused', 'refused'))).toBeUndefined();
    expect(paymentRefusal(null)).toBeUndefined();
    expect(paymentRefusal('refused')).toBeUndefined();
  });

  it("says in the app's words that a payment can no longer be sent, and any other failure as before", () => {
    const expired = { code: 'PrepareExpired', userMessage: 'This payment has expired.', retryable: false };
    for (const error of [apiAnswer(expired), submitError('submit-refused', expired)]) {
      expect(sendFailureText(error)).toBe(PASSKEY_ERROR_PREPARE_ENDED);
    }
    const node = { code: 'BroadcastRejected', userMessage: 'The network refused it.', retryable: false };
    expect(sendFailureText(submitError('submit-refused', node))).toBe('The network refused it.');
    expect(sendFailureText(submitError('submit-unknown', expired))).toBe(
      paymentFailure(submitError('submit-unknown', expired)).text,
    );
  });

  it('offers the kept signed payment again when the outcome is not known', () => {
    expect(paymentFailure(submitError('submit-unknown'))).toEqual({ text: PAYMENT_MAY_HAVE_BEEN_SENT, retry: true });
    // Also when it carries a refusal (a retryable one that outlasted the attempts): the outcome stays unknown, so the
    // same payment is offered again, and the text is wallet-api's sentence, as the package asks.
    expect(paymentFailure(submitError('submit-unknown', { userMessage: 'Busy.', retryable: true }))).toEqual({
      text: 'Busy.',
      retry: true,
    });
    // A final refusal on the last attempt does not end the offer: the outcome of the earlier attempt is still unknown.
    expect(paymentFailure(submitError('submit-unknown', { userMessage: 'Wait.', retryable: false }))).toEqual({
      text: 'Wait.',
      retry: true,
    });
  });

  describe('retryKeptPayment', () => {
    const prepared = { prepare: { prepareId: 'p-1' } };
    const signed = { hex: '00' };
    const confirmation = { challengeId: 'c', response: { id: 'AQID' } } as never;
    const kept = (code: 'submit-unknown' | 'submit-refused', refusal?: unknown, withConfirmation = false) =>
      Object.assign(new Error(code), {
        code,
        prepared,
        signed,
        ...(refusal === undefined ? {} : { refusal }),
        ...(withConfirmation ? { confirmation } : {}),
      });
    const sender = () => ({
      submit: jest.fn(async () => ({ txid: 'resubmitted' })),
      outcome: jest.fn(async () => ({ txid: 'queued' })),
    });

    it.each(['TransactionConfirmationRequired', 'TransactionConfirmationInvalid'])(
      'asks for the outcome instead of submitting again after a lost answer and %s',
      async (code) => {
        const send = sender();
        await expect(retryKeptPayment(send, kept('submit-unknown', { code }))).resolves.toEqual({
          txid: 'queued',
          alreadySubmitted: true,
        });
        expect(send.outcome).toHaveBeenCalledWith('p-1');
        expect(send.submit).not.toHaveBeenCalled();
      },
    );

    // wallet-api#176 outcome(): each answer that nothing was ever queued ends the payment with its own sentence.
    it.each([
      [409, 'PaymentNotSubmitted', 'This payment was not sent. Nothing left your wallet.'],
      [
        410,
        'PrepareExpired',
        'This payment expired before it was sent. Nothing left your wallet. Please start a new payment.',
      ],
      [404, 'PrepareNotFound', 'This payment is not known. Nothing left your wallet. Please start a new payment.'],
    ])(
      'ends the payment as refused when the outcome answers %s %s: nothing was sent',
      async (statusCode, code, text) => {
        const failure = kept('submit-unknown', { code: 'TransactionConfirmationInvalid' }, true);
        const answer = apiAnswer({ statusCode, code, userMessage: text, retryable: false });
        const send = sender();
        send.outcome.mockRejectedValueOnce(answer);
        const thrown = await retryKeptPayment(send, failure).catch((error: unknown) => error);
        expect(thrown).toMatchObject({
          message: text,
          code: 'submit-refused',
          prepared,
          signed,
          refusal: { code, userMessage: text, retryable: false },
          cause: answer,
        });
        // Every page reads it as a final refusal: wallet-api's sentence, no Try again.
        expect(submitFailureCode(thrown)).toBe('submit-refused');
        expect(paymentFailure(thrown)).toEqual({ text, retry: false });
        expect(send.submit).not.toHaveBeenCalled();
      },
    );

    it("ends the payment with the app's sentence when such an answer carries none", async () => {
      const send = sender();
      send.outcome.mockRejectedValueOnce(apiAnswer({ statusCode: 410, code: 'PrepareExpired' }));
      const thrown = await retryKeptPayment(
        send,
        kept('submit-unknown', { code: 'TransactionConfirmationRequired' }),
      ).catch((error: unknown) => error);
      expect(paymentFailure(thrown)).toEqual({
        text: 'The payment was not sent. Please start it again.',
        retry: false,
      });
    });

    // The lost attempt was queued and wallet-api answers the outcome from the payment's row: that answer is known, so
    // the old failure is not thrown again (Try again would ask for ever). The refusal carries wallet-api's code and its
    // sentence; what the page makes of BroadcastRejected and BroadcastFailed is decided against the row (checkedSubmit,
    // below).
    it.each([
      [409, 'PaymentCancelled', 'This payment was cancelled.'],
      [422, 'BroadcastRejected', 'The Bitcoin network refused this payment. Nothing left your wallet.'],
      [502, 'BroadcastFailed', 'This payment could not be sent within 24 hours. Nothing left your wallet.'],
    ])('reports a refusal that is not retried when the outcome answers %s %s', async (statusCode, code, text) => {
      const failure = kept('submit-unknown', { code: 'TransactionConfirmationInvalid' }, true);
      const answer = apiAnswer({ statusCode, code, userMessage: text, retryable: false });
      const send = sender();
      send.outcome.mockRejectedValue(answer);
      const thrown = await retryKeptPayment(send, failure).catch((error: unknown) => error);
      expect(thrown).not.toBe(failure);
      expect(thrown).toMatchObject({
        code: 'submit-refused',
        prepared,
        signed,
        refusal: { code, userMessage: text, retryable: false },
        cause: answer,
      });
      expect(paymentFailure(thrown)).toEqual({ text, retry: false });
      expect(send.submit).not.toHaveBeenCalled();
    });

    // wallet-api's 409 PaymentSpedUp: the payment's faster version is in a block and paid the recipient. That is a paid
    // payment: it resolves like an accepted repeat, under the txid of the faster version, and no page can take it for
    // a refusal and offer its order for a second payment.
    describe('a payment that paid as its faster version', () => {
      const FASTER = 'ab'.repeat(32);
      const OWN = 'cd'.repeat(32);
      const paid = (extra: Record<string, unknown> = {}) =>
        apiAnswer({ statusCode: 409, code: 'PaymentSpedUp', userMessage: 'Paid as its faster version.', ...extra });
      const keptWithTxid = (code: 'submit-unknown' | 'submit-refused', refusal?: unknown) =>
        Object.assign(kept(code, refusal), { prepared: { prepare: { prepareId: 'p-1', txid: OWN } } });

      it('resolves as sent when the outcome answers PaymentSpedUp, under the txid wallet-api names', async () => {
        const send = sender();
        send.outcome.mockRejectedValueOnce(paid({ replacedBy: FASTER }));
        await expect(
          retryKeptPayment(send, keptWithTxid('submit-unknown', { code: 'TransactionConfirmationInvalid' })),
        ).resolves.toEqual({ txid: FASTER, alreadySubmitted: true });
        expect(send.submit).not.toHaveBeenCalled();
      });

      it('resolves under the payment`s own txid when wallet-api names no faster version', async () => {
        const send = sender();
        send.outcome.mockRejectedValueOnce(paid({ replacedBy: 'not-a-txid' }));
        await expect(
          retryKeptPayment(send, keptWithTxid('submit-unknown', { code: 'TransactionConfirmationRequired' })),
        ).resolves.toEqual({ txid: OWN, alreadySubmitted: true });
      });

      it('resolves as sent when the repeated submit itself is refused with PaymentSpedUp', async () => {
        for (const refused of [
          // The package's refusal, with wallet-api's answer as the cause.
          Object.assign(kept('submit-refused', { code: 'PaymentSpedUp', userMessage: 'x', retryable: false }), {
            cause: paid({ replacedBy: FASTER }),
          }),
          Object.assign(kept('submit-refused'), { cause: paid({ replacedBy: FASTER }) }),
        ]) {
          const send = sender();
          send.submit.mockRejectedValueOnce(refused);
          await expect(retryKeptPayment(send, keptWithTxid('submit-unknown'))).resolves.toEqual({
            txid: FASTER,
            alreadySubmitted: true,
          });
        }
      });

      it('passes every other failure of the repeated submit on as it is', async () => {
        for (const refused of [
          kept('submit-refused', { code: 'PaymentCancelled', userMessage: 'x', retryable: false }),
          // An outcome that is not known says nothing, whatever the last answer was.
          kept('submit-unknown', { code: 'PaymentSpedUp', userMessage: 'x', retryable: false }),
          new Error('offline'),
        ]) {
          const send = sender();
          send.submit.mockRejectedValueOnce(refused);
          await expect(retryKeptPayment(send, keptWithTxid('submit-unknown'))).rejects.toBe(refused);
        }
      });
    });

    // wallet-api took the lost submit and answers the outcome from the payment's row: the answer is known, so Try again
    // does not ask it again without end, and checkedSubmit reads it against the row as the same answer of a submit.
    // (PaymentSpedUp is a paid payment and resolves, above.)
    it.each([
      [422, 'BroadcastRejected'],
      [502, 'BroadcastFailed'],
    ])('reports the outcome %s %s of a taken payment as the refusal of a submit', async (statusCode, code) => {
      const failure = kept('submit-unknown', { code: 'TransactionConfirmationInvalid' }, true);
      const answer = apiAnswer({ statusCode, code, userMessage: 'Nothing left your wallet.', retryable: false });
      const send = sender();
      send.outcome.mockRejectedValueOnce(answer);
      const thrown = await retryKeptPayment(send, failure).catch((error: unknown) => error);
      expect(thrown).not.toBe(failure);
      expect(thrown).toMatchObject({
        code: 'submit-refused',
        prepared,
        signed,
        confirmation,
        refusal: { code, userMessage: 'Nothing left your wallet.', retryable: false },
        cause: answer,
      });
      expect(paymentFailure(thrown).retry).toBe(false);
      expect(send.submit).not.toHaveBeenCalled();

      // With the payment's row the page follows it as sent; without one the signed payment stays kept.
      const taken = { prepare: { prepareId: 'p-1', txid: 't' } };
      const again = sender();
      again.outcome.mockRejectedValue(answer);
      const retry = () => retryKeptPayment(again, Object.assign(new Error('x'), { ...failure, prepared: taken }));
      const row = jest.fn(async () => ({ txid: 't', status: 'rejected', broadcastAt: null }) as never);
      await expect(checkedSubmit(retry(), row)).resolves.toEqual({ txid: 't', alreadySubmitted: true });
      expect(row).toHaveBeenCalledWith('t');
      await expect(checkedSubmit(retry(), async () => undefined)).rejects.toMatchObject({
        code: 'submit-unknown',
        prepared: taken,
        confirmation,
      });
    });

    // The cancellation of the payment is in a block: the payment is over, so it is neither kept nor followed as sent.
    it('ends a payment whose outcome says it was cancelled, with and without a row', async () => {
      const text = 'This payment was cancelled. It did not reach its destination; the coins are back in your wallet.';
      const failure = kept('submit-unknown', { code: 'TransactionConfirmationInvalid' }, true);
      const answer = apiAnswer({ statusCode: 409, code: 'PaymentCancelled', userMessage: text, retryable: false });
      const send = sender();
      send.outcome.mockRejectedValue(answer);
      const row = jest.fn(async () => ({ txid: 't', status: 'replaced', broadcastAt: null }) as never);
      for (const load of [row, async () => undefined]) {
        const thrown = await checkedSubmit(retryKeptPayment(send, failure), load).catch((error: unknown) => error);
        expect(thrown).toMatchObject({
          code: 'submit-refused',
          prepared,
          signed,
          refusal: { code: 'PaymentCancelled', userMessage: text, retryable: false },
          cause: answer,
        });
        expect(paymentFailure(thrown)).toEqual({ text, retry: false });
      }
      expect(row).not.toHaveBeenCalled();
      expect(send.submit).not.toHaveBeenCalled();
    });

    it("reports such an outcome with the app's sentence when wallet-api sent none", async () => {
      const send = sender();
      send.outcome.mockRejectedValueOnce(apiAnswer({ statusCode: 422, code: 'BroadcastRejected' }));
      const thrown = await retryKeptPayment(
        send,
        kept('submit-unknown', { code: 'TransactionConfirmationRequired' }),
      ).catch((error: unknown) => error);
      expect(thrown).not.toHaveProperty('confirmation');
      expect(paymentFailure(thrown)).toEqual({ text: PAYMENT_REFUSED, retry: false });
    });

    it('keeps the failure when the outcome cannot be read', async () => {
      const failure = kept('submit-unknown', { code: 'TransactionConfirmationInvalid' });
      const send = sender();
      for (const lost of [
        new Error('offline'),
        null,
        apiAnswer({ statusCode: 503, code: 'SpendLockBusy' }),
        apiAnswer({ statusCode: 409, code: 404 }),
      ]) {
        send.outcome.mockRejectedValueOnce(lost);
        await expect(retryKeptPayment(send, failure)).rejects.toBe(failure);
      }
      expect(send.submit).not.toHaveBeenCalled();
    });

    it('submits the same signed payment again otherwise, with its confirmation', async () => {
      const cases: [ReturnType<typeof kept>, Record<string, unknown>][] = [
        [kept('submit-unknown'), { outcomeUnknown: true }],
        [kept('submit-unknown', { code: 'SpendLockBusy' }, true), { outcomeUnknown: true, confirmation }],
        [kept('submit-refused', { code: 'TransactionConfirmationInvalid' }), { outcomeUnknown: false }],
        [kept('submit-refused', { code: 'PaymentUnresolved' }, true), { outcomeUnknown: false, confirmation }],
      ];
      for (const [failure, options] of cases) {
        const send = sender();
        await expect(retryKeptPayment(send, failure)).resolves.toEqual({ txid: 'resubmitted' });
        expect(send.submit).toHaveBeenCalledWith(prepared, signed, options);
        expect(send.outcome).not.toHaveBeenCalled();
      }
    });
  });

  it('tells a confirmation refused after a lost answer from every other failure', () => {
    for (const code of ['TransactionConfirmationRequired', 'TransactionConfirmationInvalid']) {
      expect(confirmationRefused(submitError('submit-unknown', { code }))).toBe(true);
      expect(confirmationRefused(submitError('submit-refused', { code }))).toBe(false);
    }
    expect(confirmationRefused(submitError('submit-unknown', { code: 'SpendLockBusy' }))).toBe(false);
    expect(confirmationRefused(submitError('submit-unknown'))).toBe(false);
    expect(confirmationRefused(undefined)).toBe(false);
  });

  // A null broadcastAt says only that no accepted answer was stored: an attempt before the refusal may have lost its
  // answer after the network took the payment.
  it('reads every refused payment as open, whatever its row says of the network, and no other payment', () => {
    const row = (status: string, broadcastAt: string | null) => ({ txid: 't', status, broadcastAt }) as never;
    for (const broadcastAt of ['2026-12-30T10:00:00.000Z', null]) {
      expect(sentNotFinal(row('rejected', broadcastAt))).toBe(true);
      expect(sentNotFinal(row('failed', broadcastAt))).toBe(true);
      for (const status of ['queued', 'broadcast', 'confirmed', 'replaced']) {
        expect(sentNotFinal(row(status, broadcastAt))).toBe(false);
      }
    }
    expect(sentNotFinal(undefined)).toBe(false);
  });

  describe('checkedSubmit', () => {
    const prepared = { prepare: { prepareId: 'p-1', txid: 't' } };
    const signed = { hex: '00' };
    const refused = (code: string, fields: Record<string, unknown> = {}) =>
      Object.assign(new Error(code), {
        code: 'submit-refused',
        prepared,
        signed,
        refusal: { code, userMessage: 'Nothing left your wallet.', retryable: false },
        ...fields,
      });

    it('passes on a sent payment and every failure that is no refusal of the network, without a read', async () => {
      const load = jest.fn();
      await expect(checkedSubmit(Promise.resolve({ txid: 't' }), load)).resolves.toEqual({ txid: 't' });
      for (const error of [
        new Error('offline'),
        refused('PrepareExpired'),
        refused('x', { refusal: undefined }),
        refused('BroadcastRejected', { code: 'submit-unknown' }),
      ]) {
        await expect(checkedSubmit(Promise.reject(error), load)).rejects.toBe(error);
      }
      expect(load).not.toHaveBeenCalled();
    });

    it.each(['BroadcastRejected', 'BroadcastFailed', 'PaymentSpedUp'])(
      'answers %s as sent for a payment with a row, whatever the row says of the network, also when it is repeated',
      async (code) => {
        const error = refused(code);
        for (const broadcastAt of [null, null, '2026-12-30T10:00:00.000Z']) {
          const load = jest.fn(async () => ({ txid: 't', status: 'rejected', broadcastAt }) as never);
          await expect(checkedSubmit(Promise.reject(error), load)).resolves.toEqual({
            txid: 't',
            alreadySubmitted: true,
          });
          expect(load).toHaveBeenCalledWith('t');
        }
      },
    );

    it('keeps the signed payment with an open outcome when its row cannot be read', async () => {
      const none = async () => undefined;
      const error = refused('BroadcastRejected');
      const thrown = await checkedSubmit(Promise.reject(error), none).catch((failure: unknown) => failure);
      expect(thrown).toMatchObject({ code: 'submit-unknown', prepared, signed, cause: error });
      expect(thrown).not.toHaveProperty('confirmation');
      expect(paymentFailure(thrown)).toEqual({ text: PAYMENT_MAY_HAVE_BEEN_SENT, retry: true });

      const confirmation = { challengeId: 'c' };
      const confirmed = refused('BroadcastRejected', { confirmation });
      const down = () => Promise.reject(new Error('offline'));
      for (const load of [none, down]) {
        await expect(checkedSubmit(Promise.reject(confirmed), load)).rejects.toMatchObject({
          code: 'submit-unknown',
          confirmation,
        });
      }
    });

    it('never drops the prepared transaction of a taken refusal whose row could not be read', async () => {
      const down = () => Promise.reject(new Error('offline'));
      const thrown = await checkedSubmit(Promise.reject(refused('BroadcastRejected')), down).catch(
        (failure: unknown) => failure,
      );
      // The page follows this transaction from now on (useSubmittedPayment), whatever Try again does.
      expect(keptPaymentTxid(thrown)).toBe('t');
    });
  });

  describe('keptPaymentTxid', () => {
    const kept = (code: string, prepared: unknown) => Object.assign(new Error(code), { code, prepared });

    it('names the prepared transaction of a payment whose outcome is not known', () => {
      expect(keptPaymentTxid(kept('submit-unknown', { prepare: { prepareId: 'p-1', txid: 't' } }))).toBe('t');
    });

    it.each([
      ['a refusal, which is known', kept('submit-refused', { prepare: { txid: 't' } })],
      ['an error that signed nothing', new Error('offline')],
      ['a failure without a prepared payment', kept('submit-unknown', undefined)],
      ['a prepared payment without a transaction', kept('submit-unknown', { prepare: { txid: '' } })],
      ['a transaction that is no text', kept('submit-unknown', { prepare: { txid: 7 } })],
      ['nothing', undefined],
    ])('names none for %s', (_name, failure) => {
      expect(keptPaymentTxid(failure)).toBeUndefined();
    });
  });

  it('never says that nothing was sent when the confirmation was refused after a lost answer', () => {
    for (const code of ['TransactionConfirmationRequired', 'TransactionConfirmationInvalid']) {
      const refusal = { code, userMessage: 'Not valid. Nothing was sent.', retryable: false };
      // The earlier attempt may have been queued: the outcome stays unknown, the same payment is offered again.
      expect(paymentFailure(submitError('submit-unknown', refusal))).toEqual({
        text: PAYMENT_MAY_HAVE_BEEN_SENT,
        retry: true,
      });
      // Without a lost answer wallet-api's sentence holds: nothing was queued.
      expect(paymentFailure(submitError('submit-refused', refusal))).toEqual({
        text: 'Not valid. Nothing was sent.',
        retry: false,
      });
    }
    // Another refusal with a code keeps its sentence; a refusal whose code is no text is read as none.
    const busy = { code: 'SpendLockBusy', userMessage: 'Busy.', retryable: true };
    expect(paymentFailure(submitError('submit-unknown', busy))).toEqual({ text: 'Busy.', retry: true });
    const numbered = { code: 403, userMessage: 'Busy.', retryable: true };
    expect(paymentFailure(submitError('submit-unknown', numbered))).toEqual({ text: 'Busy.', retry: true });
  });

  it("shows wallet-api's sentence for a refused submit and retries only where wallet-api allows it", () => {
    expect(paymentFailure(submitError('submit-refused', { userMessage: 'Wait.', retryable: true }))).toEqual({
      text: 'Wait.',
      retry: true,
    });
    expect(paymentFailure(submitError('submit-refused', { userMessage: 'Expired.', retryable: false }))).toEqual({
      text: 'Expired.',
      retry: false,
    });
    // A code outside wallet-api's catalog (for example 401 SessionInvalid): the refused title, no retry.
    expect(paymentFailure(submitError('submit-refused'))).toEqual({ text: PAYMENT_REFUSED, retry: false });
  });

  it('never offers to submit again for a refused request that holds no signed payment', () => {
    expect(paymentFailure(apiAnswer({ code: 'PaymentUnresolved', userMessage: 'Wait.', retryable: true }))).toEqual({
      text: 'Wait.',
      retry: false,
    });
  });

  it('shows no code: an answer without a sentence gets the text of its code, an error of this device its own text', () => {
    expect(paymentFailure(apiAnswer({ code: 'BadRequest' }))).toEqual({ text: PASSKEY_ERROR_FALLBACK, retry: false });
    expect(paymentFailure(new Error('Open your DFX Web Wallet first.'))).toEqual({
      text: 'Open your DFX Web Wallet first.',
      retry: false,
    });
    expect(paymentFailure(null)).toEqual({ text: PASSKEY_ERROR_FALLBACK, retry: false });
  });

  it("reads the text of a refused request that is no payment from wallet-api's sentence, never its code", () => {
    const sentence = 'Your wallet was refreshed too often. Please try again in a minute.';
    expect(walletAnswerText(apiAnswer({ code: 'AccountRateLimited', userMessage: sentence, retryable: true }))).toBe(
      sentence,
    );
    expect(walletAnswerText(apiAnswer({ code: 'BadRequest' }))).toBe(PASSKEY_ERROR_FALLBACK);
    expect(walletAnswerText(new Error('Open your DFX Web Wallet first.'))).toBe('Open your DFX Web Wallet first.');
  });
});
