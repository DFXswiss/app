import type { JSX } from 'react';
import PasskeyAccountChoiceSheet from './passkey-account-choice-sheet';
import type { AccountQuestion } from './passkey-account-question';
import PasskeyReplaceSessionSheet from './passkey-replace-session-sheet';
import PasskeySeparateAccountSheet from './passkey-separate-account-sheet';

interface PasskeyAccountQuestionSheetProps {
  question: AccountQuestion;
  // The account shown; only the choice offers it.
  onAdd: () => void;
  // The wallet's own account.
  onOwn: () => void;
  onCancel: () => void;
}

// The question before the wallet's DFX sign-in (passkey-account-question.ts), for the desk and /login/passkey.
export default function PasskeyAccountQuestionSheet({
  question: { replaces, account, separate, notice },
  onAdd,
  onOwn,
  onCancel,
}: PasskeyAccountQuestionSheetProps): JSX.Element {
  if (account) {
    return (
      <PasskeyAccountChoiceSheet
        account={account.hint}
        notice={notice}
        onAdd={onAdd}
        onSeparate={onOwn}
        onCancel={onCancel}
      />
    );
  }
  if (separate) {
    return (
      <PasskeySeparateAccountSheet notice={separate} replaces={replaces} onSeparate={onOwn} onCancel={onCancel} />
    );
  }
  return <PasskeyReplaceSessionSheet notice={notice} onContinue={onOwn} onCancel={onCancel} />;
}
