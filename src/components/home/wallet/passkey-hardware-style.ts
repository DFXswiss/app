// The controls and lines the views of the device accounts (/wallet/hardware) and of the 2-of-3 wallets (/wallet/ultra)
// share, and the sentences both sends say at a BitBox02.
export const CONFIRM_ON_BITBOX = 'Check the recipient, the amount and the fee on your BitBox02 and confirm there.';
export const CONFIRM_AGAIN = 'Confirm again';

const BUTTON =
  'min-h-[52px] w-full rounded-[12px] px-4 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:bg-dfxGray-400 disabled:text-dfxGray-800';

export const HARDWARE_PRIMARY = `${BUTTON} bg-dfxBlue-800 text-white`;
export const HARDWARE_SECONDARY = `${BUTTON} border border-dfxGray-500 bg-white`;
export const HARDWARE_TEXT = 'text-sm leading-[1.43] text-dfxGray-800';
export const HARDWARE_ALERT = 'text-sm leading-[1.43] text-dfxRed-100';
