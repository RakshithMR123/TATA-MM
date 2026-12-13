interface StatusBadgeProps {
  status: string;
}

const STATUS_STYLE_MAP: Record<string, string> = {
  // Requisition & PO & Ticket statuses
  Open: 'bg-sky-50 text-sky-800 border-sky-200',
  'Converted to PR': 'bg-slate-100 text-slate-700 border-slate-200',
  'Pending Manager Approval': 'bg-amber-50 text-amber-800 border-amber-200',
  'Pending Director Approval': 'bg-indigo-50 text-indigo-800 border-indigo-200',
  Approved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Rejected: 'bg-rose-50 text-rose-800 border-rose-200',
  Closed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  // Priorities
  Low: 'bg-slate-100 text-slate-700 border-slate-200',
  Medium: 'bg-sky-50 text-sky-800 border-sky-200',
  High: 'bg-amber-50 text-amber-800 border-amber-200',
  Urgent: 'bg-rose-50 text-rose-800 border-rose-200',
  // e-Way Bill statuses
  'e-Way Verified': 'bg-emerald-50 text-emerald-800 border-emerald-200',
  'e-Way Required': 'bg-amber-50 text-amber-800 border-amber-200',
  'Not Dispatched': 'bg-slate-100 text-slate-600 border-slate-200',
  'Import / Exempt': 'bg-slate-100 text-slate-600 border-slate-200',
  // Automated Email statuses
  'Sent via SMTP': 'bg-emerald-50 text-emerald-800 border-emerald-200',
  'Live SMTP Active': 'bg-emerald-50 text-emerald-800 border-emerald-200',
  'Logged (SMTP Preview)': 'bg-sky-50 text-sky-800 border-sky-200',
  'Outbox Preview Mode': 'bg-slate-100 text-slate-700 border-slate-200',
  Failed: 'bg-rose-50 text-rose-800 border-rose-200',
  // App Access & Email Action statuses
  Active: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Pending: 'bg-amber-50 text-amber-800 border-amber-200',
  Revoked: 'bg-rose-50 text-rose-800 border-rose-200',
  Accepted: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

export function StatusBadge({ status }: StatusBadgeProps) {
  const styles =
    STATUS_STYLE_MAP[status] ?? 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap shrink-0 ${styles}`}
    >
      {status}
    </span>
  );
}
