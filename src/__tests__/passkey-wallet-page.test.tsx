import { fireEvent, render, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import PasskeyWalletPage, { useSendPageStep } from '../components/home/wallet/passkey-wallet-page';
import { LayoutContextProvider } from '../contexts/layout.context';

function StepProbe({ onStepBack }: { onStepBack: () => void }): JSX.Element {
  const step = useSendPageStep();
  return (
    <div>
      <button type="button" onClick={() => step?.report('Send')}>
        scan
      </button>
      <button type="button" onClick={() => step?.report('Send', { inset: false })}>
        scan-flat
      </button>
      <button type="button" onClick={() => step?.report('Send', { inset: true })}>
        amount
      </button>
      <button type="button" onClick={() => step?.report('Check the payment')}>
        review
      </button>
      <button type="button" onClick={() => step?.report(null)}>
        done
      </button>
      <button type="button" onClick={() => step?.report(undefined)}>
        restore
      </button>
      <button type="button" onClick={() => step?.setBack(onStepBack)}>
        override
      </button>
      <button type="button" onClick={() => step?.setBack(undefined)}>
        clear-back
      </button>
      <button type="button" onClick={() => step?.name('Ticket', <i>Open</i>)}>
        name
      </button>
      <button type="button" onClick={() => step?.name(undefined)}>
        unname
      </button>
      <button type="button" onClick={() => step?.setBusy?.(true)}>
        hold
      </button>
      <button type="button" onClick={() => step?.setBusy?.(false)}>
        release
      </button>
    </div>
  );
}

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => `t:${text}` }),
}));

describe('PasskeyWalletPage', () => {
  it('marks the route back control inside the glass layout', () => {
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyWalletPage title="Send" onBack={jest.fn()} />
      </GlassDesignContext.Provider>,
    );
    expect(screen.getByRole('button', { name: 't:Back' })).toHaveAttribute('data-glass', 'back');
  });

  beforeEach(() => {
    document.title = 'DFX Services';
  });

  it('names the page in the heading and the document title, focuses the heading and goes back', () => {
    const onBack = jest.fn();
    const view = render(
      <PasskeyWalletPage title="Send" onBack={onBack}>
        <p>content</p>
      </PasskeyWalletPage>,
    );

    const heading = screen.getByRole('heading', { level: 1, name: 'Send' });
    expect(heading).toHaveFocus();
    // The title takes the wallet font whatever the page's content is (here a plain note, as on the no-network page).
    expect(heading).toHaveClass('text-[20px]', 'font-bold', '[font-family:var(--passkey-font)]');
    expect(screen.getByRole('region', { name: 'Send' })).toContainElement(screen.getByText('content'));
    expect(document.title).toBe('Send · DFX Web Wallet');

    const back = screen.getByRole('button', { name: 't:Back' });
    expect(back).not.toHaveAttribute('data-glass');
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);

    view.rerender(
      <PasskeyWalletPage title="Buy" onBack={onBack}>
        <p>content</p>
      </PasskeyWalletPage>,
    );
    expect(document.title).toBe('Buy · DFX Web Wallet');

    view.unmount();
    expect(document.title).toBe('DFX Services');
  });

  it('gives Back of the buy page a ring: round, 40px, navy at 28 %, no fill; focus and disabled stay visible', () => {
    const onBack = jest.fn();
    const view = render(<PasskeyWalletPage title="Buy" fit ringBack onBack={onBack} />);
    const back = screen.getByRole('button', { name: 't:Back' });
    expect(back).toHaveAttribute('data-ring', 'true');
    expect(back).toHaveClass(
      'h-10',
      'w-10',
      'rounded-full',
      'bg-transparent',
      'shadow-[inset_0_0_0_1.5px_rgba(7,36,64,0.28)]',
      'focus-visible:outline',
      'focus-visible:outline-2',
      'disabled:opacity-40',
    );
    expect(back.querySelector('svg path')).toHaveAttribute('d', 'M15 6l-6 6 6 6');
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);

    // Without ringBack the arrow stays as it was.
    view.rerender(<PasskeyWalletPage title="Buy" fit onBack={onBack} />);
    const plain = screen.getByRole('button', { name: 't:Back' });
    expect(plain).not.toHaveAttribute('data-ring');
    expect(plain).toHaveClass('h-11', 'w-11', 'rounded-[12px]');
    expect(plain).not.toHaveClass('rounded-full');
  });

  it('disables Back while a step holds the page (a running payment of a network that sends on the page)', () => {
    const onBack = jest.fn();
    render(
      <PasskeyWalletPage title="Send" onBack={onBack}>
        <StepProbe onStepBack={jest.fn()} />
      </PasskeyWalletPage>,
    );
    const back = screen.getByRole('button', { name: 't:Back' });
    expect(back).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'hold' }));
    expect(back).toBeDisabled();
    fireEvent.click(back);
    expect(onBack).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'release' }));
    expect(back).toBeEnabled();
  });

  it('disables Back while a run is busy', () => {
    const onBack = jest.fn();
    render(<PasskeyWalletPage title="Sell" busy onBack={onBack} />);
    const back = screen.getByRole('button', { name: 't:Back' });
    expect(back).toBeDisabled();
    fireEvent.click(back);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('keeps a hand-off title out of the header and focuses the title in the centered content', () => {
    render(
      <PasskeyWalletPage title="Sell" titleInContent onBack={jest.fn()}>
        <div className="fixed inset-0">
          <h1 id="passkey-wallet-page-title" tabIndex={-1}>
            Sell
          </h1>
        </div>
      </PasskeyWalletPage>,
    );

    const heading = screen.getByRole('heading', { level: 1, name: 'Sell' });
    expect(heading).toHaveFocus();
    const header = screen.getByRole('button', { name: 't:Back' }).parentElement;
    expect(header).not.toContainElement(heading);
    expect(header).toHaveClass('relative', 'z-10');
    expect(screen.getByRole('region', { name: 'Sell' })).not.toHaveClass('flex', 'flex-1', 'min-h-0');
    expect(heading.parentElement?.parentElement).toHaveClass('pb-8');
  });

  it('shows the short Receive heading while the accessible page name stays the long title', () => {
    render(
      <PasskeyWalletPage title="Receive Bitcoin to my address" heading="Receive" fit onBack={jest.fn()}>
        <p>address</p>
      </PasskeyWalletPage>,
    );

    const heading = screen.getByRole('heading', { level: 1, name: 'Receive Bitcoin to my address' });
    expect(heading).toHaveTextContent('Receive');
    expect(heading).toHaveAttribute('aria-label', 'Receive Bitcoin to my address');
    expect(heading).toHaveClass('[font-family:var(--passkey-font)]');
    const region = screen.getByRole('region', { name: 'Receive Bitcoin to my address' });
    expect(region).toContainElement(screen.getByText('address'));
    expect(region).not.toHaveAttribute('aria-labelledby');
    expect(region).toHaveClass('overflow-x-hidden');
    expect(document.title).toBe('Receive Bitcoin to my address · DFX Web Wallet');
  });

  it('lets a send step replace the heading, the inset and Back', () => {
    const onBack = jest.fn();
    const onStepBack = jest.fn();
    render(
      <PasskeyWalletPage title="Send Bitcoin to an address" onBack={onBack}>
        <StepProbe onStepBack={onStepBack} />
      </PasskeyWalletPage>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'scan' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('t:Send');
    expect(screen.getByRole('region')).not.toHaveClass('sm:mt-[calc(24px_-_var(--dfx-page-padding-top,20px))]');
    expect(document.title).toBe('t:Send · DFX Web Wallet');

    fireEvent.click(screen.getByRole('button', { name: 'scan-flat' }));
    expect(screen.getByRole('region')).not.toHaveClass('sm:mt-[calc(24px_-_var(--dfx-page-padding-top,20px))]');

    fireEvent.click(screen.getByRole('button', { name: 'amount' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('leading-[1.3]');
    expect(screen.getByRole('region')).toHaveClass('sm:mt-[calc(24px_-_var(--dfx-page-padding-top,20px))]');

    fireEvent.click(screen.getByRole('button', { name: 'review' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('t:Check the payment');
    expect(screen.getByRole('region')).toHaveClass('sm:mt-[calc(24px_-_var(--dfx-page-padding-top,20px))]');

    fireEvent.click(screen.getByRole('button', { name: 'override' }));
    fireEvent.click(screen.getByRole('button', { name: 't:Back' }));
    expect(onStepBack).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'clear-back' }));
    fireEvent.click(screen.getByRole('button', { name: 't:Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'done' }));
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.getByRole('region')).toHaveClass('sm:mt-[calc(24px_-_var(--dfx-page-padding-top,20px))]');
    expect(document.title).toBe('t:Payment sent · DFX Web Wallet');

    fireEvent.click(screen.getByRole('button', { name: 'restore' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Send Bitcoin to an address');
    expect(screen.getByRole('region')).not.toHaveClass('sm:mt-[calc(24px_-_var(--dfx-page-padding-top,20px))]');
    expect(document.title).toBe('Send Bitcoin to an address · DFX Web Wallet');
  });

  it('takes the name a page gives itself, with a note beside it, and the title of the route back', () => {
    render(
      <PasskeyWalletPage title="Support ticket" heading="Support" onBack={jest.fn()}>
        <StepProbe onStepBack={jest.fn()} />
      </PasskeyWalletPage>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'name' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Ticket' })).toHaveFocus();
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(document.title).toBe('Ticket · DFX Web Wallet');

    fireEvent.click(screen.getByRole('button', { name: 'unname' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Support ticket' })).toHaveTextContent('Support');
    expect(screen.queryByText('Open')).not.toBeInTheDocument();
    expect(document.title).toBe('Support ticket · DFX Web Wallet');
  });

  it('opens at the top of the app scroll container, which a scrolled desk left lower', () => {
    const scroller = document.createElement('div');
    scroller.scrollTo = jest.fn();
    const scrollRef = { current: scroller };
    render(
      <LayoutContextProvider scrollRef={scrollRef} modalRootRef={{ current: null }} rootRef={{ current: null }}>
        <PasskeyWalletPage title="Receive" fit onBack={jest.fn()}>
          <p>content</p>
        </PasskeyWalletPage>
      </LayoutContextProvider>,
    );
    expect(scroller.scrollTo).toHaveBeenCalledWith(0, 0);
  });
});
