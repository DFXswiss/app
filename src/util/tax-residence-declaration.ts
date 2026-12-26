// The account type a tax self-certification was made for, as the API stores it in the result of the TaxResidence step
// (DFXswiss/backend, KycTaxResidenceResult.accountType). The API evaluates the declaration by this type, also when the
// account type was changed afterwards (it then sends the step to staff with TaxResidenceAccountTypeMismatch), so the
// staff tab asks the checks of this type. Undefined for a result that names none.
export function declaredAccountType(result: string | undefined): string | undefined {
  if (!result) return undefined;

  try {
    const type = (JSON.parse(result) as { accountType?: unknown } | null)?.accountType;
    return typeof type === 'string' && type !== '' ? type : undefined;
  } catch {
    return undefined;
  }
}
