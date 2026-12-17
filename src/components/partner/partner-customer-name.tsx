import type { JSX } from 'react';
import type { PartnerCustomer } from 'src/hooks/partner-customer.hook';

// A text the API sent, or nothing when it sent none or only blanks.
function present(value?: string): string | undefined {
  const text = value?.trim();
  return text || undefined;
}

// The person's name: first name and surname as far as the API sent them.
export function partnerCustomerPersonName(
  customer: Pick<PartnerCustomer, 'firstname' | 'surname'>,
): string | undefined {
  const parts = [present(customer.firstname), present(customer.surname)].filter(Boolean);
  return parts.length ? parts.join(' ') : undefined;
}

// The name and organization of a customer, shown in its row below the wallet address. The API decides whether it sends
// them; a missing value is left out, and without both nothing is rendered. Long names wrap inside the cell.
export function PartnerCustomerName({ customer }: { customer: PartnerCustomer }): JSX.Element | null {
  const name = partnerCustomerPersonName(customer);
  const organization = present(customer.organizationName);
  if (!name && !organization) return null;

  return (
    <div data-testid="partner-customer-name" className="flex min-w-0 flex-col">
      {name && <p className="break-words text-sm font-medium text-dfxBlue-800">{name}</p>}
      {organization && <p className="break-words text-xs text-dfxGray-800">{organization}</p>}
    </div>
  );
}
