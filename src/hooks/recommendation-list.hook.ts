import { ApiError, Utils, Validations } from '@dfx.swiss/react';
import { useMemo, useState } from 'react';
import {
  CreateRecommendation,
  Recommendation,
  RecommendationStatus,
  RecommendationType,
} from 'src/dto/recommendation.dto';
import useRecommendation from 'src/hooks/recommendation.hook';
import { partition } from 'src/util/utils';

// The recommendations of the signed-in DFX account as the account page and the passkey wallet's referral page show them:
// loaded, split into the pending requests to confirm and the account's own invitations, confirmed, rejected and created.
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
  // The message of the last failed action (create, confirm, reject) and the recommendation it was about.
  error?: string;
  errorId?: number;
  // The request being confirmed or rejected, and which of the two.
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
  const [processingId, setProcessingId] = useState<number>();
  const [confirming, setConfirming] = useState(false);
  const [creating, setCreating] = useState(false);

  const [pendingRequests, invitations] = useMemo(() => splitRecommendations(recommendations), [recommendations]);

  async function load(): Promise<boolean> {
    return getRecommendations()
      .then((r) => {
        setRecommendations([...r].sort((a, b) => b.id - a.id));
        setLoadFailed(false);
        return true;
      })
      .catch(() => {
        setLoadFailed(true);
        return false;
      });
  }

  function fail(caught: unknown, id?: number): void {
    setError(errorText(caught));
    setErrorId(id);
  }

  function clearError(): void {
    setError(undefined);
    setErrorId(undefined);
  }

  async function create(data: CreateRecommendation, onCreated: () => void): Promise<void> {
    setCreating(true);
    clearError();

    return createRecommendation(data)
      .then(async () => {
        onCreated();
        await load();
      })
      .catch((caught: unknown) => fail(caught))
      .finally(() => setCreating(false));
  }

  async function act(recommendation: Recommendation, confirm: boolean): Promise<void> {
    clearError();
    setProcessingId(recommendation.id);
    setConfirming(confirm);

    const action = confirm ? confirmRecommendation : rejectRecommendation;

    return action(recommendation)
      .then(async () => {
        await load();
      })
      .catch((caught: unknown) => fail(caught, recommendation.id))
      .finally(() => {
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
    processingId,
    confirming,
    creating,
    load,
    create,
    act,
    clearError,
  };
}
