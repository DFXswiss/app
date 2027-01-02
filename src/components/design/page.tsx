import type { JSX, ReactNode } from 'react';
import { IconButton } from './button';
import { ICONS } from './icon';
import { useDesignText } from './text';

interface PageProps {
  title: ReactNode;
  // The way back. Every page has exactly one; CONTRIBUTING.md names the exceptions.
  onBack?: () => void;
  // At the far right of the header: one round button, or on a staff page the actions of the whole page.
  end?: ReactNode;
  // A staff page: as wide as the screen up to 1440px.
  wide?: boolean;
  // The main action, the last element of the page. On a phone it stays at the bottom edge.
  action?: ReactNode;
  children?: ReactNode;
}

export function Page({ title, onBack, end, wide = false, action, children }: PageProps): JSX.Element {
  const text = useDesignText();
  return (
    // The attribute tells the shell to fill the whole screen with the ground (src/wallet-design.css).
    <div className={wide ? 'ds-page ds-page-wide' : 'ds-page'} data-dfx-page="design">
      <header className="ds-page-header">
        {onBack && <IconButton raised label={text('Back')} icon={ICONS.back} onClick={onBack} />}
        <h1 className="ds-page-title">{title}</h1>
        {end && <div className="ds-page-end">{end}</div>}
      </header>
      {children}
      {action && <div className="ds-page-action">{action}</div>}
    </div>
  );
}

// Cards under a heading of their own. `main`: a main section of a customer page.
export function Section({
  title,
  main = false,
  children,
}: {
  title: ReactNode;
  main?: boolean;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="ds-section">
      <h2 className={main ? 'ds-section-title ds-section-title-main' : 'ds-section-title'}>{title}</h2>
      {children}
    </section>
  );
}
