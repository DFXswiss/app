import {
  ApiError,
  CreateRecommendation,
  Recommendation,
  RecommendationStatus,
  RecommendationType,
  Utils,
  Validations,
  useRecommendation,
} from '@dfx.swiss/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { retriedRead } from 'src/util/retried-read.util';
import { partition } from 'src/util/utils';

// The recommendations of the signed-in DFX account on the passkey wallet's referral page (/wallet/referral): loaded,
// split into the pending requests to confirm and the account's own invitations, confirmed, rejected and created. It is
// the wallet page's own copy of the list logic of the account page (/account), which keeps its code untouched.
// The DFX API decides who may invite whom; this only sends the user's intent and keeps its answer.

// The checks of the invitation form: a name, and an e-mail address only when one is given.
export function recommendationRules(): Record<keyof CreateRecommendation, unknown> {
  return Utils.createRules({ recommendedAlias: Validations.Required, recommendedMail: Validations.Mail });
}

// Pending requests to confirm first, the account's own invitations second, each newest first as loaded.
export function splitRecommendations(recommendations?: Recommendation[]): [Recommendation[], Recommendation[]] {
  return partition(
    recommendations,
    (r) => r.type === RecommendationType.REQUEST && r.status === RecommendationStatus.PENDING,
  );
}

function errorText(error: unknown): string {
  return (error as ApiError).message ?? 'Unknown error';
}

export interface RecommendationList {
  // The loaded list, newest first; undefined until the first load answered.
  recommendations?: Recommendation[];
  pendingRequests: Recommendation[];
  invitations: Recommendation[];
  // The last load failed. The list keeps what it showed before.
  loadFailed: boolean;
  // The message of the last failed confirm or reject and the request it was about.
  error?: string;
  errorId?: number;
  // The message of the last failed create, kept apart so a refused confirm or reject never shows as the refusal of an
  // invitation.
  createError?: string;
  // The request being confirmed or rejected, and which of the two. While it is set, act takes no other request.
  processingId?: number;
  confirming: boolean;
  creating: boolean;
  // Loads the list again and answers whether it loaded; never rejects (a failure sets loadFailed).
  load: () => Promise<boolean>;
  // Creates an invitation; after the API took it, onCreated runs and the list loads again.
  create: (data: CreateRecommendation, onCreated: () => void) => Promise<void>;
  // Confirms or rejects a pending request; afterwards the list loads again.
  act: (recommendation: Recommendation, confirm: boolean) => Promise<void>;
  clearError: () => void;
}

export function useRecommendationList(): RecommendationList {
  const { getRecommendations, createRecommendation, confirmRecommendation, rejectRecommendation } = useRecommendation();

  const [recommendations, setRecommendations] = useState<Recommendation[]>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string>();
  const [errorId, setErrorId] = useState<number>();
  const [createError, setCreateError] = useState<string>();
  const [processingId, setProcessingId] = useState<number>();
  // Set synchronously, so a second tap before the next render is turned away as well.
  const acting = useRef(false);
  // The same for a create: a double Enter or a double submit within one render sends one invitation.
  const creatingNow = useRef(false);
  // The number of the newest load: only its answer may set the list or loadFailed.
  const loadSeq = useRef(0);
  // Whether the list is still shown: a load of a list that is gone is not asked again.
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  const [confirming, setConfirming] = useState(false);
  const [creating, setCreating] = useState(false);

  const [pendingRequests, invitations] = useMemo(() => splitRecommendations(recommendations), [recommendations]);

  async function load(): Promise<boolean> {
    const seq = ++loadSeq.current;
    // a failed answer that can pass is asked again, for the newest load of a list that is still shown only
    return retriedRead(() => getRecommendations(), { isCurrent: () => isShown.current && seq === loadSeq.current })
      .then((r) => {
        if (seq === loadSeq.current) {
          setRecommendations([...r].sort((a, b) => b.id - a.id));
          setLoadFailed(false);
        }
        return true;
      })
      .catch(() => {
        if (seq === loadSeq.current) setLoadFailed(true);
        return false;
      });
  }

  function fail(caught: unknown, id: number): void {
    setError(errorText(caught));
    setErrorId(id);
  }

  function clearError(): void {
    setError(undefined);
    setErrorId(undefined);
    setCreateError(undefined);
  }

  async function create(data: CreateRecommendation, onCreated: () => void): Promise<void> {
    if (creatingNow.current) return;
    creatingNow.current = true;
    setCreating(true);
    clearError();

    return createRecommendation(data)
      .then(async () => {
        onCreated();
        await load();
      })
      .catch((caught: unknown) => setCreateError(errorText(caught)))
      .finally(() => {
        creatingNow.current = false;
        setCreating(false);
      });
  }

  async function act(recommendation: Recommendation, confirm: boolean): Promise<void> {
    if (acting.current) return;
    acting.current = true;
    clearError();
    setProcessingId(recommendation.id);
    setConfirming(confirm);

    const action = confirm ? confirmRecommendation : rejectRecommendation;

    return action(recommendation.id)
      .then(async () => {
        await load();
      })
      .catch((caught: unknown) => fail(caught, recommendation.id))
      .finally(() => {
        acting.current = false;
        setProcessingId(undefined);
        setConfirming(false);
      });
  }

  return {
    recommendations,
    pendingRequests,
    invitations,
    loadFailed,
    error,
    errorId,
    createError,
    processingId,
    confirming,
    creating,
    load,
    create,
    act,
    clearError,
  };
}
