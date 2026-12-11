import { fireEvent, render, screen } from '@testing-library/react';
import { MutableRefObject, ReactElement } from 'react';
import { RecallDetailsModal } from '../components/compliance/recall-details-modal';
import { LayoutContextProvider } from '../contexts/layout.context';
import { RecallInfo } from '../hooks/compliance.hook';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

jest.mock('../components/compliance/recall-details', () => ({
  RecallDetails: ({ recall }: { recall: { id: number } }) => <p data-testid="recall-details">recall {recall.id}</p>,
}));

const RECALL = { id: 7 } as unknown as RecallInfo;

// The real Modal portals into the layout root, as in the app.
function renderInLayout(ui: ReactElement): void {
  const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
  const empty: MutableRefObject<HTMLDivElement | null> = { current: null };
  render(
    <>
      <div ref={rootRef} />
      <LayoutContextProvider modalRootRef={empty} scrollRef={empty} rootRef={rootRef}>
        {ui}
      </LayoutContextProvider>
    </>,
  );
}

describe('RecallDetailsModal', () => {
  it('renders nothing while closed or without a recall', () => {
    renderInLayout(<RecallDetailsModal isOpen={false} recall={RECALL} onClose={jest.fn()} />);
    renderInLayout(<RecallDetailsModal isOpen recall={undefined} onClose={jest.fn()} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the recall in a named dialog that its close control, its Close button, Escape and the backdrop close', () => {
    const onClose = jest.fn();
    renderInLayout(<RecallDetailsModal isOpen recall={RECALL} onClose={onClose} />);

    const dialog = screen.getByRole('dialog', { name: 'Recall' });
    expect(dialog).toHaveClass('bg-white', 'max-w-lg');
    expect(screen.getByRole('heading', { name: 'Recall' })).toBeInTheDocument();
    expect(screen.getByTestId('recall-details')).toHaveTextContent('recall 7');

    fireEvent.click(screen.getByTestId('modal-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    // the header row's close control comes first, the dialog's own Close button after the content
    const [headerClose, ownClose] = screen.getAllByRole('button', { name: 'Close' });
    expect(headerClose).toBe(screen.getByTestId('modal-close'));
    fireEvent.click(ownClose);
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(3);
    fireEvent.mouseDown(screen.getByTestId('modal-backdrop'));
    fireEvent.click(screen.getByTestId('modal-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(4);
  });
});
