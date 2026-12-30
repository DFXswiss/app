// The reasons staff give when they fail a TaxResidence step: the codes the API takes (DFXswiss/backend,
// TaxResidenceRejectReason) with the labels of the staff tab, and the stored step comment split for staff.

import {
  TaxResidenceRejectReason,
  TaxResidenceRejectReasonLabels,
  splitTaxResidenceComment,
} from 'src/util/tax-residence-reject-reason';

describe('TaxResidenceRejectReason', () => {
  it('names exactly the five codes of the API, each with its label', () => {
    expect(TaxResidenceRejectReasonLabels).toEqual({
      TaxResidenceIncomplete: 'Angaben unvollständig',
      TaxResidenceAddressMismatch: 'Steuerlicher Wohnsitz stimmt nicht mit der Wohnsitzadresse überein',
      TinNotPlausible: 'TIN nicht plausibel',
      EntityClassificationNotPlausible: 'Klassifikation der Organisation nicht plausibel',
      ControllingPersonsIncomplete: 'Beherrschende Personen unvollständig',
    });
    expect(Object.values(TaxResidenceRejectReason)).toEqual(Object.keys(TaxResidenceRejectReasonLabels));
  });
});

describe('splitTaxResidenceComment', () => {
  it.each([
    ['a reason code', 'TinNotPlausible', [], ['TIN nicht plausibel']],
    [
      'the codes of the review job and of a fail',
      'EntitySelfCertification;NoTinDeclared;ControllingPersonsIncomplete',
      ['EntitySelfCertification', 'NoTinDeclared'],
      ['Beherrschende Personen unvollständig'],
    ],
    [
      'two reason codes',
      'TaxResidenceIncomplete;TaxResidenceAddressMismatch',
      [],
      ['Angaben unvollständig', 'Steuerlicher Wohnsitz stimmt nicht mit der Wohnsitzadresse überein'],
    ],
    [
      'only codes of the review job',
      'TaxResidenceVerifiedCountryMismatch',
      ['TaxResidenceVerifiedCountryMismatch'],
      [],
    ],
    [
      'the review reason of a classification that differs from the onboarding',
      'TaxEntityClassificationDiffersFromOnboarding;EntityClassificationNotPlausible',
      ['TaxEntityClassificationDiffersFromOnboarding'],
      ['Klassifikation der Organisation nicht plausibel'],
    ],
    ['parts named like properties of every object', 'constructor;toString', ['constructor', 'toString'], []],
    ['free text of an older fail', 'TIN nicht plausibel', ['TIN nicht plausibel'], []],
    ['empty parts', ';TinNotPlausible;', [], ['TIN nicht plausibel']],
    ['an empty comment', '', [], []],
  ])('splits %s into the review reasons and the labels of the reason codes', (_case, comment, review, rejection) => {
    expect(splitTaxResidenceComment(comment)).toEqual({ reviewReasons: review, rejectionLabels: rejection });
  });
});
