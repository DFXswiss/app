import type { JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { PULL_THRESHOLD, usePullOffset, type PullOffset } from './passkey-pull-refresh';

// The indicator of pull to reload (switch walletPullToRefresh, passkey-pull-refresh.ts) above the wallet card of the
// installed app: it opens with the pull, turns its arrow with it, says "Release to reload" past the threshold and spins
// while the reload runs. It follows the pull on its own, so the wallet screen does not render while the finger moves.
// Nothing is rendered while nothing is pulled and no reload runs.

export const RELOADING_HEIGHT = 48;

interface PasskeyPullIndicatorProps {
  pull: PullOffset;
  reloading: boolean;
}

export default function PasskeyPullIndicator({ pull, reloading }: PasskeyPullIndicatorProps): JSX.Element | null {
  const { translate } = useSettingsContext();
  const offset = usePullOffset(pull);
  if (offset <= 0 && !reloading) return null;
  const armed = offset >= PULL_THRESHOLD;
  const label = reloading ? 'Reloading…' : armed ? 'Release to reload' : 'Pull down to reload';
  return (
    <div
      data-testid="passkey-pull-indicator"
      data-state={reloading ? 'reloading' : armed ? 'armed' : 'pulling'}
      className="flex items-end justify-center overflow-hidden"
      style={{ height: reloading ? RELOADING_HEIGHT : offset }}
    >
      <div
        role="status"
        className="mb-2 flex h-9 items-center gap-2 rounded-full bg-dfxGray-300 px-3 text-sm leading-[1.43] text-dfxBlue-800"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className={`h-5 w-5 shrink-0 ${reloading ? 'motion-safe:animate-spin' : ''}`}
          style={reloading ? undefined : { transform: `rotate(${Math.min(offset / PULL_THRESHOLD, 1) * 270}deg)` }}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M20 12a8 8 0 1 1-2.34-5.66" />
          <path d="M20 4v4h-4" />
        </svg>
        <span>{translate('screens/home', label)}</span>
      </div>
    </div>
  );
}
