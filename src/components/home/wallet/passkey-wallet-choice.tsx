import type { ButtonHTMLAttributes, JSX, ReactNode } from 'react';

// One row of the wallet selection of the login and connect screens (`dfx-wallet-auth-choices` in wallet-design.css):
// the logo in its square, the name with an optional note under it, and the arrow of a choice that can be taken. The
// login choices of home.screen.tsx and the device choice of the hardware wallet page share it, so both look the same.
// The stylesheet's `.dfx-wallet-auth-choices > button` rules need it as a direct child of that container.
interface WalletChoiceProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'type'> {
  icon: ReactNode;
  // Already translated.
  label: string;
  // Already translated: a short line under the name.
  note?: string;
}

export function WalletChoice({ icon, label, note, disabled, ...button }: WalletChoiceProps): JSX.Element {
  return (
    <button type="button" disabled={disabled} {...button}>
      <span className="dfx-wallet-auth-choice-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="dfx-wallet-auth-choice-label">
        <strong>{label}</strong>
        {note && <small>{note}</small>}
      </span>
      {!disabled && (
        <span className="dfx-wallet-auth-choice-arrow" aria-hidden="true">
          ›
        </span>
      )}
    </button>
  );
}
