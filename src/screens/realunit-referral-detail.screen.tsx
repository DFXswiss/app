import { ApiError, useAuthContext } from '@dfx.swiss/react';
import { SpinnerSize, StyledButton, StyledButtonWidth, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import type { JSX } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { ErrorHint } from 'src/components/error-hint';
import { ConfirmationOverlay } from 'src/components/overlay/confirmation-overlay';
import { isRealunitPrivilegedRole } from 'src/config/realunit-dashboard-roles';
import { useSettingsContext } from 'src/contexts/settings.context';
import {
  RealUnitCodeKind,
  RealUnitManualReviewStatus,
  RealUnitReferralRelationDetail,
} from 'src/dto/realunit-referral.dto';
import { useRealunitGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import { useRealunitReferral } from 'src/hooks/realunit-referral.hook';
import { CODE_KIND_LABEL, REVIEW_STATUS_LABEL } from 'src/util/referral-labels';
import { formatSwissDateTimeWithSeconds } from 'src/util/utils';

type ReferralAction = 'approve' | 'reject' | 'manualPrize';

export default function RealunitReferralDetailScreen(): JSX.Element {
  useRealunitGuard();

  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  const { session } = useAuthContext();
  const { id } = useParams<{ id: string }>();
  const { getRelation, approveRelation, rejectRelation, createManualPrize } = useRealunitReferral();

  const [relation, setRelation] = useState<RealUnitReferralRelationDetail>();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [notFound, setNotFound] = useState(false);
  const [pendingAction, setPendingAction] = useState<ReferralAction | undefined>();
  const [actionInFlight, setActionInFlight] = useState(false);
  const [reason, setReason] = useState('');
  // Raised on every id the screen opens; an action answer that arrives under another attempt belongs to a record
  // the screen has left and is dropped.
  const attempt = useRef(0);
  // The path id the screen shows now; a late action answer compares its relation with it.
  const shownId = useRef<string | undefined>(undefined);
  // Raised to read the shown relation again after a late action on it succeeded (A → B → A).
  const [reload, setReload] = useState(0);

  // The route decides the context (promo or referral), so title and back target are right before the
  // relation has loaded.
  const isPromo = useLocation().pathname.startsWith('/realunit/promo/');
  const detailTitle = translate('screens/referral', isPromo ? 'Promo redemption' : 'Referral Detail');

  useLayoutOptions({ title: detailTitle, backButton: true });

  useEffect(() => {
    attempt.current += 1;
    shownId.current = id;
    setError(undefined);
    setNotFound(false);
    setRelation(undefined); // drop any stale record so the loading/not-found guards work on an id change
    // A dialog opened for the previous record must not act on this one.
    setPendingAction(undefined);
    setReason('');

    // A path id that is no relation id cannot name a relation, so it is not sent to the API.
    const relationId = Number(id);
    if (!Number.isInteger(relationId) || relationId <= 0) {
      setIsLoading(false);
      setNotFound(true);
      return;
    }

    // An answer for an id the screen has left (A → B, or A → B → A) must not overwrite the shown record.
    let current = true;
    setIsLoading(true);
    getRelation(relationId)
      .then((res) => current && setRelation(res))
      .catch((e: ApiError) => {
        if (!current) return;
        if (e.statusCode === 404) setNotFound(true);
        else setError(e.message ?? 'Unknown error');
      })
      .finally(() => current && setIsLoading(false));

    return () => {
      current = false;
    };
  }, [id, getRelation, reload]);

  // Links from before the split open every redemption under /realunit/referral/:id. Once the record
  // is known, move to the route of its kind so title, Back and the section nav match it.
  useEffect(() => {
    if (!relation) return;
    const relationIsPromo = relation.kind === RealUnitCodeKind.PROMO;
    if (relationIsPromo !== isPromo) {
      navigate(`/realunit/${relationIsPromo ? 'promo' : 'referral'}/${relation.id}`, { replace: true });
    }
  }, [relation, isPromo]);

  if (isLoading && !relation) return <StyledLoadingSpinner size={SpinnerSize.LG} />;
  if (error && !relation) return <ErrorHint message={error} />;
  if (notFound && !relation)
    return <p className="text-dfxGray-700">{translate('screens/referral', 'Relation not found')}</p>;
  if (!relation) return <StyledLoadingSpinner size={SpinnerSize.LG} />;

  const canReview = relation.reviewStatus === RealUnitManualReviewStatus.PENDING && !relation.credited;
  // Only the privileged roles award a manual prize: the RealUnit role reviews relations, but not this action.
  const canManualPrize =
    relation.reviewStatus === RealUnitManualReviewStatus.APPROVED &&
    !relation.credited &&
    isRealunitPrivilegedRole(session?.role);

  const rows: [string, string][] = [
    [translate('screens/referral', 'Kind'), translate('screens/referral', CODE_KIND_LABEL[relation.kind])],
    [translate('screens/referral', 'Code'), relation.code],
    ['ID', String(relation.id)],
    [translate('screens/referral', 'User ID'), String(relation.userId)],
    [
      translate('screens/referral', 'Guest account'),
      relation.guestAccountId != null ? String(relation.guestAccountId) : '-',
    ],
    [translate('screens/referral', 'Name'), relation.guestName ?? '-'],
    // A promo code has no referrer, so the row would always be empty there.
    ...(relation.kind === RealUnitCodeKind.PROMO
      ? []
      : ([
          [
            translate('screens/referral', 'Referrer account'),
            relation.referrerAccountId != null ? String(relation.referrerAccountId) : '-',
          ],
        ] as [string, string][])),
    [
      translate('screens/referral', 'Review Status'),
      relation.reviewStatus ? translate('screens/referral', REVIEW_STATUS_LABEL[relation.reviewStatus]) : '-',
    ],
    [
      translate('screens/referral', 'Credited'),
      relation.credited ? translate('general/actions', 'Yes') : translate('general/actions', 'No'),
    ],
    [translate('screens/referral', 'Remittance info'), relation.qualifyingBuyReference ?? '-'],
    [
      translate('screens/referral', 'Consumed at'),
      relation.consumedAt ? formatSwissDateTimeWithSeconds(relation.consumedAt) : '-',
    ],
    [translate('screens/referral', 'Created'), formatSwissDateTimeWithSeconds(relation.created)],
  ];

  const historyRows: [string, string][] = [
    [translate('screens/referral', 'Reviewed by'), relation.reviewedBy ?? '-'],
    [
      translate('screens/referral', 'Reviewed at'),
      relation.reviewedAt ? formatSwissDateTimeWithSeconds(relation.reviewedAt) : '-',
    ],
    [translate('screens/referral', 'Review reason'), relation.reviewReason ?? '-'],
    [translate('screens/referral', 'Manually rewarded by'), relation.manualRewardedBy ?? '-'],
    [
      translate('screens/referral', 'Manually rewarded at'),
      relation.manualRewardedAt ? formatSwissDateTimeWithSeconds(relation.manualRewardedAt) : '-',
    ],
    [translate('screens/referral', 'Manual reward reason'), relation.manualRewardReason ?? '-'],
  ];

  function renderTable(title: string, entries: [string, string][]): JSX.Element {
    return (
      <>
        <h2 className="text-dfxGray-700 mb-2 mt-4">{title}</h2>
        <table className="w-full border-collapse bg-white rounded-lg shadow-sm">
          <tbody>
            {entries.map(([key, value]) => (
              <tr key={key} className="border-b border-dfxGray-300 transition-colors hover:bg-dfxGray-300">
                <td className="px-4 py-3 text-left text-sm font-semibold text-dfxBlue-800 w-1/3">{key}</td>
                <td className="px-4 py-3 text-left text-sm text-dfxBlue-800 break-all">{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </>
    );
  }

  const actionLabel = (action: ReferralAction): string =>
    action === 'approve'
      ? translate('screens/referral', 'Approve')
      : action === 'reject'
        ? translate('screens/referral', 'Reject')
        : translate('screens/referral', 'Award manual prize');

  // An arrow function keeps the narrowing of `relation` from the early returns above (TS 5.4+), so
  // no unreachable guard is needed: the overlay that calls this only renders with a loaded relation.
  const runAction = async (action: ReferralAction): Promise<void> => {
    const trimmed = reason.trim();
    if (!trimmed) throw new Error(translate('screens/referral', 'Enter a reason'));
    const actionAttempt = attempt.current;
    setActionInFlight(true);
    try {
      const updated =
        action === 'approve'
          ? await approveRelation(relation.id, trimmed)
          : action === 'reject'
            ? await rejectRelation(relation.id, trimmed)
            : await createManualPrize(relation.id, trimmed);
      // The screen moved to another id (A → B, or A → B → A) while the action ran: its answer is not shown. When
      // the screen shows the acted-on relation again, its read may predate the action, so it is read once more.
      if (attempt.current !== actionAttempt) {
        if (Number(shownId.current) === relation.id) setReload((n) => n + 1);
        return;
      }
      setRelation(updated);
      setPendingAction(undefined);
      setReason('');
    } finally {
      setActionInFlight(false);
    }
  };

  return (
    <div className="w-full">
      {renderTable(detailTitle, rows)}
      {renderTable(translate('screens/referral', 'Review history'), historyRows)}

      {canReview && (
        <div className="mt-6 flex flex-col gap-3">
          <StyledButton
            label={translate('screens/referral', 'Approve')}
            onClick={() => {
              setReason('');
              setPendingAction('approve');
            }}
            disabled={!!pendingAction || actionInFlight}
            width={StyledButtonWidth.FULL}
          />
          <StyledButton
            label={translate('screens/referral', 'Reject')}
            onClick={() => {
              setReason('');
              setPendingAction('reject');
            }}
            disabled={!!pendingAction || actionInFlight}
            width={StyledButtonWidth.FULL}
          />
        </div>
      )}

      {canManualPrize && (
        <div className="mt-6">
          <StyledButton
            label={translate('screens/referral', 'Award manual prize')}
            onClick={() => {
              setReason('');
              setPendingAction('manualPrize');
            }}
            disabled={!!pendingAction || actionInFlight}
            width={StyledButtonWidth.FULL}
          />
        </div>
      )}

      {pendingAction && (
        <div className="mt-6">
          <ConfirmationOverlay
            message={translate('screens/referral', 'Enter a reason for this action.')}
            messageContent={
              <textarea
                className="px-3 py-2 text-sm border border-dfxGray-400 rounded bg-white text-dfxBlue-800 w-full"
                rows={3}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={translate('screens/referral', 'Enter a reason')}
              />
            }
            cancelLabel={translate('general/actions', 'Cancel')}
            confirmLabel={actionLabel(pendingAction)}
            onCancel={() => {
              if (!actionInFlight) {
                setPendingAction(undefined);
                setReason('');
              }
            }}
            onConfirm={() => runAction(pendingAction)}
          />
        </div>
      )}

      <div className="mt-6">
        <StyledButton
          label={translate('general/actions', 'Back')}
          onClick={() => navigate(isPromo ? '/realunit/promo' : '/realunit/referral')}
          disabled={actionInFlight}
          width={StyledButtonWidth.FULL}
        />
      </div>
    </div>
  );
}
