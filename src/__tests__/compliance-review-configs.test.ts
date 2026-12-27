// The review tab configuration of the compliance screen: every condition of a check item in both outcomes, the
// tabs shown only with their step, and the tab of the tax self-certification (KYC step TaxResidence).

import { CheckItemConfig, reviewTabs } from 'src/components/compliance/compliance-review-configs';
import { UserDataDetail } from 'src/hooks/compliance.hook';

const items = (key: string): CheckItemConfig[] => {
  const tab = reviewTabs.find((t) => t.key === key);
  if (!tab) throw new Error(`No tab ${key}`);
  return tab.checkItems;
};

const user = (data: Partial<UserDataDetail>) => ({ id: 1, ...data }) as UserDataDetail;

describe('review tabs', () => {
  it('have unique keys and a step for every KYC tab', () => {
    const keys = reviewTabs.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(reviewTabs.filter((t) => t.group === 'kyc' && !t.stepName)).toEqual([]);
  });

  it('evaluate every condition of a check item in both outcomes', () => {
    const conditions = reviewTabs.flatMap((t) => t.checkItems).filter((i) => i.condition);
    expect(conditions.length).toBeGreaterThan(0);
    for (const item of conditions) {
      const expected = item.condition?.({ signerCount: '1' });
      expect(item.condition?.({ signerCount: '2' })).toBe(!expected);
    }

    const visible = reviewTabs.flatMap((t) => t.checkItems).filter((i) => i.id === 'verifiedNameMatch');
    expect(visible.length).toBeGreaterThan(0);
    for (const item of visible) {
      expect(item.visibleCondition?.(user({ verifiedName: 'Ada Lovelace' }))).toBe(true);
      expect(item.visibleCondition?.(user({ verifiedName: '  ' }))).toBe(false);
      expect(item.visibleCondition?.(user({}))).toBe(false);
    }

    const alternatives = reviewTabs.flatMap((t) => t.checkItems).filter((i) => i.altCondition);
    expect(alternatives.length).toBeGreaterThan(0);
    for (const item of alternatives) {
      expect(item.altCondition?.(user({ accountType: 'SoleProprietorship' }))).toBe(true);
      expect(item.altCondition?.(user({ accountType: 'Personal' }))).toBe(false);
    }
  });

  it('mark only the tax residence tab as shown only with its step (the API switches the step itself)', () => {
    expect(reviewTabs.filter((t) => t.onlyWithStep).map((t) => t.key)).toEqual(['taxResidence']);
  });

  // an account can have several self-certifications in review; every other tab reviews the newest attempt of its step
  it('let only the tax residence tab open on the step an overview item names', () => {
    expect(reviewTabs.filter((t) => t.stepFromUrl).map((t) => t.key)).toEqual(['taxResidence']);
  });
});

describe('the tax residence tab', () => {
  const tab = reviewTabs.find((t) => t.key === 'taxResidence');

  it('reviews the step TaxResidence only for a user who has it, after the beneficial owners', () => {
    expect(tab).toMatchObject({
      stepName: 'TaxResidence',
      group: 'kyc',
      onlyWithStep: true,
      showResult: false,
    });
    const keys = reviewTabs.map((t) => t.key);
    expect(keys.indexOf('taxResidence')).toBe(keys.indexOf('beneficialOwner') + 1);
  });

  // the API takes a fail of the step only with one or more of its reason codes as the comment (400 otherwise)
  it('offers the reason codes of the API with their labels and requires one for a rejection', () => {
    expect(tab?.rejectionReasons).toEqual([
      { value: 'TaxResidenceIncomplete', label: 'Angaben unvollständig' },
      {
        value: 'TaxResidenceAddressMismatch',
        label: 'Steuerlicher Wohnsitz stimmt nicht mit der Wohnsitzadresse überein',
      },
      { value: 'TinNotPlausible', label: 'TIN nicht plausibel' },
      { value: 'EntityClassificationNotPlausible', label: 'Klassifikation der Organisation nicht plausibel' },
      { value: 'ControllingPersonsIncomplete', label: 'Beherrschende Personen unvollständig' },
    ]);
    expect(tab?.reasonRequired).toBe(true);
    // every other tab keeps its texts and saves a rejection without a reason as before
    expect(reviewTabs.filter((t) => t.reasonRequired).map((t) => t.key)).toEqual(['taxResidence']);
    expect(
      reviewTabs
        .filter((t) => t.key !== 'taxResidence')
        .flatMap((t) => t.rejectionReasons.filter((r) => typeof r !== 'string')),
    ).toEqual([]);
  });

  it('asks the checks of an individual or of an organization', () => {
    const visibleFor = (accountType: string) =>
      items('taxResidence')
        .filter((i) => i.type !== 'info' && (!i.visibleCondition || i.visibleCondition(user({ accountType }))))
        .map((i) => i.id);

    expect(visibleFor('Personal')).toEqual([
      'residenceCountryDeclared',
      'verifiedCountryDeclared',
      'birthdayMatches',
      'tinPlausible',
    ]);
    expect(visibleFor('Organization')).toEqual([
      'residenceCountryDeclared',
      'tinPlausible',
      'classificationPlausible',
      'controllingPersonsComplete',
    ]);
  });

  // the API evaluates a declaration by the account type it was made for, also after the account type changed
  it('asks the checks of the account type the declaration was made for, whatever the account is now', () => {
    const visibleFor = (accountType: string | undefined, declared: string | undefined) =>
      items('taxResidence')
        .filter(
          (i) => i.type !== 'info' && (!i.visibleCondition || i.visibleCondition(user({ accountType }), declared)),
        )
        .map((i) => i.id);
    const individual = ['residenceCountryDeclared', 'verifiedCountryDeclared', 'birthdayMatches', 'tinPlausible'];
    const entity = [
      'residenceCountryDeclared',
      'tinPlausible',
      'classificationPlausible',
      'controllingPersonsComplete',
    ];

    expect(visibleFor('Personal', 'Organization')).toEqual(entity);
    expect(visibleFor(undefined, 'Organization')).toEqual(entity);
    expect(visibleFor('Organization', 'Personal')).toEqual(individual);
    expect(visibleFor('Organization', 'SoleProprietorship')).toEqual(individual);
    // a declaration that names no type falls back to the account
    expect(visibleFor('Organization', undefined)).toEqual(entity);
  });

  it('reads the declared account type from the result of the step and shows both types', () => {
    const step = (result?: string) => ({
      id: 1,
      name: 'TaxResidence',
      status: 'ManualReview',
      sequenceNumber: 0,
      result,
      created: '2026-12-15',
    });

    expect(tab?.declaredAccountType?.(step('{"accountType":"Organization"}'))).toBe('Organization');
    expect(tab?.declaredAccountType?.(step())).toBeUndefined();
    expect(tab?.declaredAccountType?.(undefined)).toBeUndefined();
    expect(reviewTabs.filter((t) => t.declaredAccountType).map((t) => t.key)).toEqual(['taxResidence']);
    expect(
      items('taxResidence')
        .filter((i) => i.type === 'info' && /Kontotyp/.test(i.label))
        .map((i) => [i.label, i.value]),
    ).toEqual([
      ['Kontotyp bei Abgabe', '{declaredAccountType}'],
      ['Aktueller Kontotyp', '{accountType}'],
    ]);
  });
});
