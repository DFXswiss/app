// The reasons staff give when they fail a TaxResidence step, as the DFX API takes them (DFXswiss/backend,
// TaxResidenceRejectReason): PUT kyc/admin/step/:id with the status Failed takes as its comment one or more of these
// codes joined by ';' and refuses a fail without one or with any other part (400); the API mails the customer each
// reason translated. The staff tab shows the German label and sends the code.
//
// A mirror of the staff API, not of the SDK: the app calls this endpoint through its own request
// (useCompliance().updateKycStep), and @dfx.swiss/react does not describe it, so no package version replaces it (unlike
// the TODO block of src/util/tax-residence.ts). This module imports nothing, so the staff screens do not load the SDK
// for it.

export enum TaxResidenceRejectReason {
  TAX_RESIDENCE_INCOMPLETE = 'TaxResidenceIncomplete',
  TAX_RESIDENCE_ADDRESS_MISMATCH = 'TaxResidenceAddressMismatch',
  TIN_NOT_PLAUSIBLE = 'TinNotPlausible',
  ENTITY_CLASSIFICATION_NOT_PLAUSIBLE = 'EntityClassificationNotPlausible',
  CONTROLLING_PERSONS_INCOMPLETE = 'ControllingPersonsIncomplete',
}

// The label of each code in the staff tab, in the order the tab offers them.
export const TaxResidenceRejectReasonLabels: Record<TaxResidenceRejectReason, string> = {
  [TaxResidenceRejectReason.TAX_RESIDENCE_INCOMPLETE]: 'Angaben unvollständig',
  [TaxResidenceRejectReason.TAX_RESIDENCE_ADDRESS_MISMATCH]:
    'Steuerlicher Wohnsitz stimmt nicht mit der Wohnsitzadresse überein',
  [TaxResidenceRejectReason.TIN_NOT_PLAUSIBLE]: 'TIN nicht plausibel',
  [TaxResidenceRejectReason.ENTITY_CLASSIFICATION_NOT_PLAUSIBLE]: 'Klassifikation der Organisation nicht plausibel',
  [TaxResidenceRejectReason.CONTROLLING_PERSONS_INCOMPLETE]: 'Beherrschende Personen unvollständig',
};

const RejectReasons: string[] = Object.values(TaxResidenceRejectReason);

export interface TaxResidenceCommentReasons {
  // the parts that are no reason code of a fail (the codes of the review job, a free comment), as they are stored
  reviewReasons: string[];
  // the labels of the reason codes staff gave when they failed the step
  rejectionLabels: string[];
}

// The stored comment of a TaxResidence step split for staff: the API adds the reason codes of a fail to the codes of
// the review job, all joined by ';'. The reason codes become their labels; every other part stays as it is.
export function splitTaxResidenceComment(comment: string): TaxResidenceCommentReasons {
  const parts = comment.split(';').filter((part) => part !== '');

  return {
    reviewReasons: parts.filter((part) => !RejectReasons.includes(part)),
    rejectionLabels: parts
      .filter((part) => RejectReasons.includes(part))
      .map((part) => TaxResidenceRejectReasonLabels[part as TaxResidenceRejectReason]),
  };
}
