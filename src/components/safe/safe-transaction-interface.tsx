import { Fragment, useState } from 'react';
import { useSafeContext } from 'src/contexts/safe.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { TransactionMode, TransactionType } from 'src/dto/safe.dto';
import { accountKey } from 'src/util/safe-account';
import { ButtonGroup, ButtonGroupSize } from './button-group';
import { DepositInterface } from './deposit-interface';
import { ReceiveInterface } from './receive-interface';
import { SendInterface } from './send-interface';
import { SwapInterface } from './swap-interface';
import { WithdrawInterface } from './withdraw-interface';

export const SafeTransactionInterface = () => {
  const { translate } = useSettingsContext();
  const { selectedAccount } = useSafeContext();
  const [mode, setMode] = useState<TransactionMode | undefined>(undefined);
  const [transactionType, setTransactionType] = useState<TransactionType>(TransactionType.FIAT);

  return (
    <div>
      <div className="mb-2 flex justify-center">
        <ButtonGroup<TransactionMode>
          items={[TransactionMode.DEPOSIT, TransactionMode.WITHDRAW, TransactionMode.SWAP]}
          selected={mode}
          onClick={setMode}
          buttonLabel={(mode) => {
            switch (mode) {
              case TransactionMode.DEPOSIT:
                return translate('screens/safe', 'Deposit');
              case TransactionMode.WITHDRAW:
                return translate('screens/safe', 'Withdraw');
              case TransactionMode.SWAP:
                return translate('screens/safe', 'Swap');
            }
          }}
          isHeader={true}
        />
      </div>
      {(mode === TransactionMode.DEPOSIT || mode === TransactionMode.WITHDRAW) && (
        <div className="flex items-center gap-2 mb-4">
          <span className="text-sm text-dfxGray-700">{translate('screens/payment', 'Type')}:</span>
          <ButtonGroup<TransactionType>
            items={[TransactionType.FIAT, TransactionType.CRYPTO]}
            selected={transactionType}
            onClick={setTransactionType}
            buttonLabel={(type) =>
              type === TransactionType.FIAT ? translate('screens/safe', 'Fiat') : translate('screens/safe', 'Crypto')
            }
            size={ButtonGroupSize.SM}
          />
        </div>
      )}
      {/* A new form for each account: no amount, quote or order of the Safe selected before stays on the screen */}
      <Fragment key={selectedAccount && accountKey(selectedAccount)}>
        {mode === TransactionMode.DEPOSIT &&
          (transactionType === TransactionType.FIAT ? <DepositInterface /> : <ReceiveInterface />)}
        {mode === TransactionMode.WITHDRAW &&
          (transactionType === TransactionType.FIAT ? <WithdrawInterface /> : <SendInterface />)}
        {mode === TransactionMode.SWAP && <SwapInterface />}
      </Fragment>
    </div>
  );
};
