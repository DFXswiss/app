import { DfxIcon, IconSize, IconVariant } from '@dfx.swiss/react-components';
import { type JSX, type ReactNode } from 'react';

export interface CheckboxRowProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  // the accessible name where the visible text alone does not tell rows apart (it starts with or contains that text);
  // without it the name is the visible text
  name?: string;
  centered?: boolean;
  children: ReactNode;
}

// A checkbox with its text, with the look of StyledCheckboxRow of the component library. That row is a div with a
// click handler: it takes no focus, has no role and tells assistive technology no state, so it cannot be ticked with
// the keyboard. Here the control is a native checkbox inside its label: it is reached with Tab, ticked with Space and
// announced with its text and state. The native box lies transparent over the icon that shows its state, so a pointer
// and a screen reader's touch exploration find it where it is drawn; the icon gets the focus outline while the box has
// the keyboard focus.
export function CheckboxRow({ checked, onChange, name, centered, children }: CheckboxRowProps): JSX.Element {
  return (
    <label className={`flex gap-4 rounded cursor-pointer ${centered ? 'justify-center' : 'justify-start'}`}>
      <span className="relative shrink-0">
        <input
          type="checkbox"
          className="peer absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
          checked={checked}
          aria-label={name}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span
          aria-hidden="true"
          className="block rounded peer-focus-visible:outline-2 peer-focus-visible:outline-dfxBlue-400"
        >
          <DfxIcon icon={checked ? IconVariant.CHECKBOX_CHECKED : IconVariant.CHECKBOX_EMPTY} size={IconSize.LG} />
        </span>
      </span>
      <span className="text-dfxBlue-800">{children}</span>
    </label>
  );
}
