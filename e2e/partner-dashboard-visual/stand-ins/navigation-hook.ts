// Real src/hooks/navigation.hook is replaced because it depends on full app-handling routing state.
export function useNavigation() {
  return {
    clearParams: () => undefined,
    navigate: () => undefined,
  };
}
