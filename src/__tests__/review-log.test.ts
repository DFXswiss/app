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
});
