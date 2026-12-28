// The deposit of a sell or swap route on the payment routes screen. The API sends no deposit for a route on a chain
// that is switched off at the moment (Lightning, Spark) or for an inactive route: the card then shows the route without
// a deposit address and deposit blockchains instead of breaking the screen.

export interface RouteDeposit<B> {
  address: string;
  blockchains: B[];
}

export interface RouteItem {
  label: string;
  text: string;
}

export function depositBlockchainsText<B>(
  deposit: RouteDeposit<B> | undefined,
  blockchainName: (blockchain: B) => string,
): string {
  return deposit?.blockchains.map(blockchainName).join(', ') ?? '';
}

export function depositItems<B>(
  deposit: RouteDeposit<B> | undefined,
  labels: { address: string; blockchains: string },
  formatAddress: (address: string) => string,
  blockchainName: (blockchain: B) => string,
): RouteItem[] {
  if (!deposit) return [];

  return [
    { label: labels.address, text: formatAddress(deposit.address) },
    { label: labels.blockchains, text: depositBlockchainsText(deposit, blockchainName) },
  ];
}
