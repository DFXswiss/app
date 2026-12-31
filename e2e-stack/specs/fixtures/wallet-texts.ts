/**
 * Texts of the wallet's sign-in that read differently in the two positions of the app switch walletGlassDesign, as one
 * pattern each: the texts without the glass design first, the shorter ones of the glass design second.
 */

/** The label of the wallet name on the welcome step. The create step of an e-mail account has "Wallet name" in both. */
export const WALLET_NAME = /Wallet name|Give your wallet a name/;

/** The heading of the step that sets the password of a new password wallet. */
export const SET_HEADING = /^Set your (wallet )?password$/;

/** The checkbox that keeps the wallet unlocked on this device, on every step of a password. */
export const KEEP_UNLOCKED = /^Keep (the wallet unlocked on this device|unlocked) for 7 days/;
