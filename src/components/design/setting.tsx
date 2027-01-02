import type { JSX, ReactNode } from 'react';
import { Icon, ICONS } from './icon';
import { useDesignText } from './text';

// The word a setting that applies at once says when it has done so. Its region is there before the word comes, so a
// screen reader announces it. Every other attribute goes to the region.
export function Saved({ shown, ...region }: { shown: boolean; 'data-testid'?: string }): JSX.Element {
  const text = useDesignText();
  return (
    <span role="status" className="ds-saved" {...region}>
      {shown && (
        <>
          <Icon path={ICONS.check} />
          {text('Saved')}
        </>
      )}
    </span>
  );
}

// A field that applies at once, with "Saved" at the right of its label for the time it is true.
export function Setting({
  saved,
  children,
  ...region
}: {
  saved: boolean;
  children: ReactNode;
  'data-testid'?: string;
}): JSX.Element {
  return (
    <div className="ds-setting">
      {children}
      <Saved shown={saved} {...region} />
    </div>
  );
}
