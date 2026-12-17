// This marker lets Back show the home screen at / while a bare / still redirects to sign-in.
export const HOME_SCREEN_STATE = { homeScreen: true } as const;

export function isHomeScreenState(state: unknown): boolean {
  return typeof state === 'object' && state !== null && 'homeScreen' in state && state.homeScreen === true;
}
