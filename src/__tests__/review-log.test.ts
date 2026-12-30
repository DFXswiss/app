import { formatReviewLogRecord, reviewLogAnswer } from 'src/util/review-log';

describe('reviewLogAnswer', () => {
  it.each([
    ['Yes', 'Ja'],
    ['No', 'Nein'],
    ['2', '2'],
    ['', '—'],
    [undefined, '—'],
  ])('writes %p as %p', (value, answer) => {
    expect(reviewLogAnswer(value)).toBe(answer);
  });
});

describe('formatReviewLogRecord', () => {
  const checks = [
    { label: 'Die angegebenen TINs sind plausibel', answer: 'Ja' },
    { label: 'Das angegebene Geburtsdatum stimmt mit dem verifizierten überein', answer: '—' },
  ];

  it('writes the checks and the decision of an acceptance', () => {
    expect(formatReviewLogRecord({ checks, decisionLabel: 'Die Selbstauskunft wird:', decision: 'Akzeptiert' })).toBe(
      'Die angegebenen TINs sind plausibel: Ja | Das angegebene Geburtsdatum stimmt mit dem verifizierten überein: — | Die Selbstauskunft wird: Akzeptiert',
    );
  });

  it('adds the reason of a rejection', () => {
    expect(
      formatReviewLogRecord({
        checks: [],
        decisionLabel: 'Die Selbstauskunft wird:',
        decision: 'Abgelehnt',
        rejectionReason: 'TIN nicht plausibel',
      }),
    ).toBe('Die Selbstauskunft wird: Abgelehnt | Ablehnungsgrund: TIN nicht plausibel');
  });

  it('names the code a rejection sent after the reason as the tab shows it', () => {
    expect(
      formatReviewLogRecord({
        checks,
        decisionLabel: 'Die Selbstauskunft wird:',
        decision: 'Abgelehnt',
        rejectionReason: 'TIN nicht plausibel',
        rejectionCode: 'TinNotPlausible',
      }),
    ).toBe(
      'Die angegebenen TINs sind plausibel: Ja | Das angegebene Geburtsdatum stimmt mit dem verifizierten überein: — | Die Selbstauskunft wird: Abgelehnt | Ablehnungsgrund: TIN nicht plausibel (TinNotPlausible)',
    );
  });

  // the checks of the tax self-certification follow the account type it was made for
  it.each([
    ['Organization', 'Personal'],
    ['Personal', 'Organization'],
    ['Organization', '-'],
  ])('names first that the declaration was made as %s for an account that is %s now', (declared, current) => {
    expect(
      formatReviewLogRecord({
        checks,
        decisionLabel: 'Die Selbstauskunft wird:',
        decision: 'Akzeptiert',
        accountTypeMismatch: { declared, current },
      }),
    ).toBe(
      `Kontotyp weicht ab (Kontotyp bei Abgabe: ${declared}, Aktueller Kontotyp: ${current}) | Die angegebenen TINs sind plausibel: Ja | Das angegebene Geburtsdatum stimmt mit dem verifizierten überein: — | Die Selbstauskunft wird: Akzeptiert`,
    );
  });

  // the API can store another status than the one a decision asked for, and the stored status can stay unread
  it.each(['ManualReview', 'Unconfirmed'])(
    'records the decision as the one asked for and names the stored status %s',
    (storedStatus) => {
      expect(
        formatReviewLogRecord({
          checks: [],
          decisionLabel: 'Die Selbstauskunft wird:',
          decision: 'Akzeptiert',
          storedStatus,
        }),
      ).toBe(`Die Selbstauskunft wird: Akzeptiert (angefragt; gespeicherter Status: ${storedStatus})`);
    },
  );

  it('names a reason sent as its own text once', () => {
    expect(
      formatReviewLogRecord({
        checks: [],
        decisionLabel: 'Entscheid:',
        decision: 'Abgelehnt',
        rejectionReason: 'Falsches Dokument',
        rejectionCode: 'Falsches Dokument',
      }),
    ).toBe('Entscheid: Abgelehnt | Ablehnungsgrund: Falsches Dokument');
  });
});
