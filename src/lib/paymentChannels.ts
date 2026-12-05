// Shared "payment channel" label map — was previously defined only inside
// ClientRenewalsPage.tsx (PAYMENT_CHANNEL_LABELS), where it was used for renewal payments only.
// Pulled out here (2026-12-05) so ClientRegistrationModal (New Client event) and the Upsell
// popover can use the exact same labels/order for their own new payment-channel fields, instead
// of duplicating this map — order matters here too (drives dropdown option order wherever this
// is iterated with Object.keys(...)).
import { RenewalPaymentChannel } from '../types/database';

export const PAYMENT_CHANNEL_LABELS: Record<RenewalPaymentChannel, string> = {
  masry: 'Egyptian Bank Account',
  al_mashreq: 'Al Mashreq Account',
  western_union: 'Western Union',
  saudi_bank: 'Saudi Account',
  mahdy: 'Mahdy',
  tabby: 'Tabby',
  tamara: 'Tamara',
  kesra: 'Kesra',
};

export const PAYMENT_CHANNEL_OPTIONS = Object.keys(PAYMENT_CHANNEL_LABELS) as RenewalPaymentChannel[];
