/**
 * The header in which the request guard of a run on a real environment (fixtures/environment.ts) names the address
 * whose answer it gave the browser after it followed a redirect itself. The guard answers the browser under the address
 * the page asked for, so without the header nobody in the page or the test could tell that the answer went through a
 * redirect. The guard sets it whenever it followed at least one redirect, also when the chain returned to the address
 * asked, and it holds the final absolute URL; a direct answer never carries it (a copy the server sent is removed).
 *
 * fixtures/evm-signer.ts (issuedChallengeOf) reads it: a company challenge answered through any redirect gets no
 * signature. A module of its own, so that the guard and the signer share the name without importing each other.
 */
export const GUARD_FINAL_URL_HEADER = 'x-e2e-guard-final-url';
