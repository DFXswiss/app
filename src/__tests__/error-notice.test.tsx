// A failure of the API on a migrated page: the texts and the report of ErrorHint (src/components/error-hint.tsx) in the
// notice of DESIGN.md.
const mockReport = jest.fn();
jest.mock('src/hooks/report-displayed-error.hook', () => ({
  useReportDisplayedError: (...args: unknown[]) => mockReport(...args),
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (section: string, text: string) => `${section}: ${text}` }),
}));

import { render, screen } from '@testing-library/react';
import { ErrorNotice } from '../components/error-notice';
import { BlockedBankRejection, KnownRejectionType } from '../util/known-rejections';
import { PENDING_WALLET_REQUEST_HINT } from '../util/pending-wallet-request';

const GENERIC = 'Something went wrong. Please try again. If the issue persists please reach out to our support.';

it('shows an unknown failure with a sentence before the message of the API', () => {
  render(<ErrorNotice message="The API failed" />);
  expect(screen.getByText(`general/errors: ${GENERIC}`)).toHaveClass('ds-notice-heading');
  expect(screen.getByRole('alert')).toHaveTextContent('The API failed');
  expect(mockReport).toHaveBeenLastCalledWith('The API failed', undefined);
});

it('explains a refusal it knows, without the message of the API', () => {
  render(<ErrorNotice message="refused" code={BlockedBankRejection.apiCode} />);
  expect(screen.getByRole('alert')).toHaveTextContent(`general/errors: ${BlockedBankRejection.hint}`);
  expect(screen.queryByText('refused')).not.toBeInTheDocument();
  expect(mockReport).toHaveBeenLastCalledWith('refused', KnownRejectionType);
});

it('says what to do while the wallet waits for an answer', () => {
  render(<ErrorNotice message={PENDING_WALLET_REQUEST_HINT} />);
  expect(screen.getByRole('alert')).toHaveTextContent(`screens/home: ${PENDING_WALLET_REQUEST_HINT}`);
});
