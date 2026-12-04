// Real src/contexts/app-handling.context is replaced because it requires SDK session, balance, store and iframe hooks.
export const CloseType = { CANCEL: 'cancel' } as const;

export function useAppHandlingContext() {
  // Navigation reads params/isEmbedded; BackButton reads closeServices on this preview path.
  return {
    closeServices: () => false,
    isEmbedded: false,
    params: {},
  };
}
