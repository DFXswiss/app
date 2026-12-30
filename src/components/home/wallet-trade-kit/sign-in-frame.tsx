import type { JSX } from 'react';
import type { WalletTradeFrame } from '../wallet/passkey-desk';
import { FitScreen } from './fit-screen';

// The frame of the sign-in states of the fitted bank purchase (waiting, failed, locked; walletTradeFrame of
// wallet-trade.tsx): the FitScreen of the buy, the content on top and Try again pinned as the main button at the
// bottom. Part of the flow's code (wallet-buy-flow.tsx hands it on), so the wallet requests it only with the flow.
export function TradeSignInFrame({ content, action, testId }: WalletTradeFrame): JSX.Element {
  return (
    <FitScreen
      top
      testId={testId}
      main={content}
      actions={
        action ? (
          <button type="button" className="wtk-primary" disabled={action.disabled} onClick={action.onClick}>
            {action.label}
          </button>
        ) : null
      }
    />
  );
}
