/**
 * The header in which the request guard of a run on a real environment (fixtures/environment.ts) names the address
 * whose answer it gave the browser after it followed a redirect itself. The guard answers the browser under the address
 * the page asked for, so without the header nobody in the page or the test could tell that the answer came from
 * another address. It is set only on an answer that went through a redirect, and holds the final absolute URL.
 *
 * fixtures/evm-signer.ts (issuedChallengeOf) reads it: a company challenge answered through a redirect gets no
 * signature. A module of its own, so that the guard and the signer share the name without importing each other.
 */
export const GUARD_FINAL_URL_HEADER = 'x-e2e-guard-final-url';
