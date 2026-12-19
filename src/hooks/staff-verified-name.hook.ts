import { useAuthContext } from '@dfx.swiss/react';
import { useEffect, useState } from 'react';
import { useSessionUser } from 'src/contexts/session-user.context';
import { staffSessionCapabilities } from 'src/util/staff-action-capability.util';
import { useCompliance } from './compliance.hook';
import { useRealunitSupport } from './realunit-support.hook';
import { useSupportDashboard } from './support-dashboard.hook';

// Which clerk route names the staff member: the support clerk for a session the API lets into the support dashboard
// (capability canOpenSupportDashboard: Support, Marketing, Compliance and above), else the RealUnit clerk (the RealUnit
// staff role). The API decides through the capability; the app holds no role for it.
type ClerkSource = 'sup' | 'ru';

const cache = new Map<string, Promise<string | undefined>>();

function cacheKey(account: number, source: ClerkSource): string {
  return `${source}:${account}`;
}

function readVerifiedName(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function clearStaffVerifiedNameCache(): void {
  cache.clear();
}

export function useStaffVerifiedName(): { name?: string; isLoading: boolean; error?: string } {
  const { session } = useAuthContext();
  const { user } = useSessionUser();
  const { getUserData } = useCompliance();
  const { getMyClerk: getSupportClerk } = useSupportDashboard();
  const { getMyClerk: getRealunitClerk } = useRealunitSupport();
  const account = session?.account;
  // undefined until the user of the current session is loaded: nothing is decided before
  const source: ClerkSource | undefined =
    user === undefined ? undefined : staffSessionCapabilities(user).canOpenSupportDashboard ? 'sup' : 'ru';
  const [resolved, setResolved] = useState<{ key: string; name?: string; error?: string }>();

  useEffect(() => {
    if (account == null || source === undefined) {
      setResolved(undefined);
      return;
    }

    let cancelled = false;
    const key = cacheKey(account, source);

    let pending = cache.get(key);
    if (!pending) {
      const loadClerk = source === 'ru' ? getRealunitClerk : getSupportClerk;
      pending = loadClerk()
        .then((clerk) => readVerifiedName(clerk))
        // 404/403 while the companion API clerk route is not deployed yet: fall through to userData.
        .catch(() => undefined)
        .then((fromClerk) => {
          if (fromClerk) return fromClerk;
          return getUserData(account).then((data) => readVerifiedName(data.userData.verifiedName));
        })
        .catch((e: unknown) => {
          cache.delete(key);
          throw e;
        });
      cache.set(key, pending);
    }

    pending
      .then((name) => {
        if (!cancelled) setResolved({ key, name });
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setResolved({
            key,
            name: undefined,
            error: e instanceof Error && e.message ? e.message : 'Unknown error',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [account, source]);

  if (account == null) return { name: undefined, isLoading: false, error: undefined };
  if (source === undefined) return { name: undefined, isLoading: true, error: undefined };
  const key = cacheKey(account, source);
  if (!resolved || resolved.key !== key) return { name: undefined, isLoading: true, error: undefined };
  return { name: resolved.name, isLoading: false, error: resolved.error };
}
