export const TREDS_PLATFORMS = ['RXIL', 'M1xchange', 'Invoicemart', 'C2treds', 'Other'] as const;

export const inr = (n: number | null | undefined) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(n ?? 0));

export const CREDIT_STATUS: Record<string, string> = {
  none: 'Not applied', applied: 'Under review', approved: 'Approved', rejected: 'Not approved', suspended: 'Suspended',
};

export const ACCEPTANCE: Record<string, string> = {
  not_required: '—', pending: 'Waiting for you', accepted: 'Accepted', disputed: 'Disputed',
};

export const TREDS_STATUS: Record<string, string> = {
  not_applicable: '—', eligible: 'Eligible for TReDS', uploaded: 'On TReDS', accepted: 'Accepted on TReDS',
  financed: 'Financed', settled: 'Settled', rejected: 'Rejected on TReDS',
};

export const TURNOVER: Record<string, string> = {
  under_50cr: 'Under ₹50 crore', '50_250cr': '₹50–250 crore', over_250cr: 'Over ₹250 crore',
};

export const errMsg = (e: unknown) =>
  (e as { message?: string })?.message?.replace(/^.*?ERROR:\s*/, '') || 'Something went wrong';
