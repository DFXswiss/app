// The review tab configuration of the compliance screen: every condition of a check item in both outcomes, the
// feature switch of a tab, and the tab of the tax self-certification (KYC step TaxResidence).

import { CheckItemConfig, isReviewTabEnabled, reviewTabs } from 'src/components/compliance/compliance-review-configs';
import { FeatureFlags } from 'src/config/feature-flags';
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

  it('show a tab without a feature switch always, and one with a switch only while it is on', () => {
    const initial = FeatureFlags.kycTaxResidence;
    try {
      expect(isReviewTabEnabled({})).toBe(true);
      FeatureFlags.kycTaxResidence = true;
      expect(isReviewTabEnabled({ feature: 'kycTaxResidence' })).toBe(true);
      FeatureFlags.kycTaxResidence = false;
      expect(isReviewTabEnabled({ feature: 'kycTaxResidence' })).toBe(false);
    } finally {
      FeatureFlags.kycTaxResidence = initial;
    }
  });
});

describe('the tax residence tab', () => {
  const tab = reviewTabs.find((t) => t.key === 'taxResidence');

  it('reviews the step TaxResidence behind the switch kycTaxResidence, after the beneficial owners', () => {
    expect(tab).toMatchObject({
      stepName: 'TaxResidence',
      group: 'kyc',
      feature: 'kycTaxResidence',
      showResult: false,
    });
    const keys = reviewTabs.map((t) => t.key);
    expect(keys.indexOf('taxResidence')).toBe(keys.indexOf('beneficialOwner') + 1);
    expect(tab?.rejectionReasons.length).toBeGreaterThan(0);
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
});
