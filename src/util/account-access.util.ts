import { UserRole } from '@dfx.swiss/react';

// The role a VIP wallet of the account carries (data of the account, shown as the VIP toggle's state). Whether the
// session may change it, and whether a grant takes effect, are answers of the API (permissions of GET support/:id).
export const VIP_ROLE = UserRole.VIP;
