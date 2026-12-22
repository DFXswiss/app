// The assets a visitor without an address can sign up for in custody. A module of its own: the home screen reads it in
// the entry chunk, and importing it from connect-address.tsx pulled that lazily loaded screen, its dropdown and the
// whole asset icon set into the entry chunk with it (#1181).
export const CustodyAssets = ['ZCHF', 'FPS', 'DEPSPresale'];
