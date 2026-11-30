// WebAuthn ids are base64url. The wallet package does not export its byte helpers.

export function credentialBytes(id: string): Uint8Array {
  const padded = id.replace(/-/g, '+').replace(/_/g, '/');
  const text = padded + '='.repeat((4 - (padded.length % 4)) % 4);
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
