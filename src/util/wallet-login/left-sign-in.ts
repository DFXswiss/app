// The sign-ins whose page is gone. A page that began a sign-in hands it a sign function; when the page goes, it marks
// that function here, and the sign-in asks before each of its steps: one that was left asks nothing again, asks the
// wallet for nothing and changes no session.
const left = new WeakSet<object>();

export function leaveSignIn(sign: object): void {
  left.add(sign);
}

export function isSignInLeft(sign: object): boolean {
  return left.has(sign);
}
