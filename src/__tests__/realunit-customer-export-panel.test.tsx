jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div role="alert">{message}</div>,
}));
// the fallback text is translated: the mock answers it in German, every other key as itself
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => (key === 'Unknown error' ? 'Unbekannter Fehler' : key),
  }),
}));

const mockExport = jest.fn();
jest.mock('src/hooks/realunit-compliance.hook', () => ({
  useRealunitCompliance: () => ({ exportCustomers: mockExport }),
}));

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CustomerExportPanel } from 'src/components/realunit/customer-export-panel';

const button = (): HTMLElement => screen.getByRole('button');
const period = (from: string, to: string): void => {
  fireEvent.change(screen.getByLabelText('From'), { target: { value: from } });
  fireEvent.change(screen.getByLabelText('Until'), { target: { value: to } });
};

describe('CustomerExportPanel', () => {
  beforeEach(() => {
    mockExport.mockReset();
    render(<CustomerExportPanel />);
  });

  it('needs both days and leaves their order to the API', () => {
    expect(button()).toBeDisabled();
    period('2026-12-01', '');
    expect(button()).toBeDisabled();
    period('', '2026-12-01');
    expect(button()).toBeDisabled();
    period('2026-12-31', '2026-12-01');
    expect(button()).toBeEnabled();
  });

  it('downloads the file of the period and cannot be started twice', async () => {
    let finish: () => void = () => undefined;
    mockExport.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    period('2026-12-01', '2026-12-31');

    fireEvent.click(button());

    expect(mockExport).toHaveBeenCalledWith('2026-12-01', '2026-12-31');
    expect(button()).toBeDisabled();
    // the period cannot change under a running download
    expect(screen.getByLabelText('From')).toBeDisabled();
    expect(screen.getByLabelText('Until')).toBeDisabled();
    finish();
    await waitFor(() => expect(button()).toBeEnabled());
    expect(screen.getByLabelText('From')).toBeEnabled();
    expect(screen.getByLabelText('Until')).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows why the export was refused and clears it on the next try', async () => {
    let fail: (reason: unknown) => void = () => undefined;
    mockExport
      .mockRejectedValueOnce(new Error('Daily limit reached'))
      .mockReturnValueOnce(new Promise<void>((_resolve, reject) => (fail = reject)))
      .mockRejectedValueOnce(new Error(''));
    period('2026-12-01', '2026-12-31');

    fireEvent.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent('Daily limit reached');

    fireEvent.click(button());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fail({});
    expect(await screen.findByRole('alert')).toHaveTextContent('Unbekannter Fehler');

    // a refusal without a message text
    fireEvent.click(button());
    await waitFor(() => expect(mockExport).toHaveBeenCalledTimes(3));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unbekannter Fehler');
  });

  it.each(['From', 'Until'])('removes a refusal when the %s day changes', async (label) => {
    mockExport.mockRejectedValueOnce(new Error('From must not be after to'));
    period('2026-12-31', '2026-12-01');
    fireEvent.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent('From must not be after to');

    fireEvent.change(screen.getByLabelText(label), { target: { value: '2026-11-30' } });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
