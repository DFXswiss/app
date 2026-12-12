jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div role="alert">{message}</div>,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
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

  it('needs both days, in order', () => {
    expect(button()).toBeDisabled();
    period('2026-12-01', '');
    expect(button()).toBeDisabled();
    period('2026-12-31', '2026-12-01');
    expect(button()).toBeDisabled();
    period('2026-12-01', '2026-12-01');
    expect(button()).toBeEnabled();
  });

  it('downloads the file of the period and cannot be started twice', async () => {
    let finish: () => void = () => undefined;
    mockExport.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    period('2026-12-01', '2026-12-31');

    fireEvent.click(button());

    expect(mockExport).toHaveBeenCalledWith('2026-12-01', '2026-12-31');
    expect(button()).toBeDisabled();
    finish();
    await waitFor(() => expect(button()).toBeEnabled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows why the export was refused and clears it on the next try', async () => {
    mockExport.mockRejectedValueOnce(new Error('Daily limit reached')).mockRejectedValueOnce({});
    period('2026-12-01', '2026-12-31');

    fireEvent.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent('Daily limit reached');

    fireEvent.click(button());
    expect(await screen.findByText('Unknown error')).toBeInTheDocument();
  });
});
