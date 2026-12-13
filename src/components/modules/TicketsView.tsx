import { useMemo, useState, type FormEvent } from 'react';
import { ArrowRightCircle, Search } from 'lucide-react';
import {
  CURRENCIES,
  DEPARTMENTS,
  DIRECTOR_THRESHOLD_INR,
  PRIORITIES,
  type Currency,
  type EmailRule,
  type Material,
  type PurchaseRequisition,
  type Ticket,
  type TicketPriority,
  type UserRole,
} from '../../types/erp';
import { formatCurrency, formatDateTime, formatINR } from '../../lib/api';
import { convertTicketToPr, createTicket } from '../../lib/firestoreErp';
import { StatusBadge } from '../StatusBadge';

interface TicketsViewProps {
  userId: string;
  activeRole: UserRole;
  materials: Material[];
  tickets: Ticket[];
  requisitions: PurchaseRequisition[];
  emailRules: EmailRule[];
  fxRate: number;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export function TicketsView({
  userId,
  activeRole,
  materials,
  tickets,
  requisitions,
  emailRules,
  fxRate,
  onRefresh,
  onNotify,
}: TicketsViewProps) {
  const [subject, setSubject] = useState('');
  const [department, setDepartment] = useState<string>(DEPARTMENTS[0]);
  const [materialId, setMaterialId] = useState<string>(
    materials[0] ? materials[0].id : ''
  );
  const [quantity, setQuantity] = useState('10');
  const [priority, setPriority] = useState<TicketPriority>('Medium');
  const [currency, setCurrency] = useState<Currency>('INR');
  const [unitPrice, setUnitPrice] = useState(
    materials[0] ? String(materials[0].standard_price_inr) : '0'
  );
  const [justification, setJustification] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Open' | 'Converted to PR'>('ALL');

  const selectedMaterial = useMemo(
    () => materials.find((m) => m.id === materialId) ?? null,
    [materials, materialId]
  );

  const canConvert =
    activeRole === 'Department Manager' || activeRole === 'System Admin';

  const handleMaterialChange = (newId: string) => {
    setMaterialId(newId);
    const mat = materials.find((m) => m.id === newId);
    if (mat) {
      const suggested =
        currency === 'USD'
          ? (mat.standard_price_inr / fxRate).toFixed(2)
          : String(mat.standard_price_inr);
      setUnitPrice(suggested);
    }
  };

  const handleCurrencyChange = (nextCurrency: Currency) => {
    setCurrency(nextCurrency);
    if (selectedMaterial) {
      const suggested =
        nextCurrency === 'USD'
          ? (selectedMaterial.standard_price_inr / fxRate).toFixed(2)
          : String(selectedMaterial.standard_price_inr);
      setUnitPrice(suggested);
    }
  };

  const estimatedCalc = useMemo(() => {
    const qty = Number(quantity) || 0;
    const price = Number(unitPrice) || 0;
    const gstRate = selectedMaterial?.gst_rate ?? 0;
    const subtotal = qty * price;
    const gst = (subtotal * gstRate) / 100;
    const grand = subtotal + gst;
    const inrEq = currency === 'USD' ? grand * fxRate : grand;
    return { subtotal, gstRate, gst, grand, inrEq };
  }, [quantity, unitPrice, selectedMaterial, currency, fxRate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const created = await createTicket(userId, activeRole, tickets, materials, {
        subject,
        department,
        material_id: materialId,
        quantity: Number(quantity),
        priority,
        currency,
        estimated_unit_price: Number(unitPrice),
        justification,
      });
      onNotify('success', `Ticket ${created.ticket_number} raised and saved to Firestore.`);
      setSubject('');
      setJustification('');
      setQuantity('10');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to create ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConvertToPr = async (ticket: Ticket) => {
    setConvertingId(ticket.id);
    try {
      const pr = await convertTicketToPr(
        userId,
        activeRole,
        ticket,
        materials,
        requisitions,
        fxRate,
        emailRules
      );
      onNotify(
        'success',
        `Converted ${ticket.ticket_number} into Purchase Requisition ${pr.pr_number}.`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Conversion failed.');
    } finally {
      setConvertingId(null);
    }
  };

  const filteredTickets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.ticket_number.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        t.mm_code.toLowerCase().includes(q) ||
        t.department.toLowerCase().includes(q)
      );
    });
  }, [tickets, search, statusFilter]);

  return (
    <div className="space-y-6">
      {/* Ticket Creation Form */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="mb-5">
          <h2 className="text-base font-semibold text-slate-900">
            Raise Material Request Ticket
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Submit department material requirements linked to an active Material Master (MM) code.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Ticket Subject
              </label>
              <input
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g., Additional 304 Stainless Steel Sheets for Line-3"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2] focus:border-[#0070F2]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Department / Cost Center
              </label>
              <select
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
              >
                {DEPARTMENTS.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-5">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Material (MM Code)
              </label>
              <select
                required
                value={materialId}
                onChange={(e) => handleMaterialChange(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
              >
                {materials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.mm_code} — {m.name} ({m.uom})
                  </option>
                ))}
              </select>
              {selectedMaterial && (
                <p className="mt-1 text-xs text-slate-500 font-mono">
                  HSN {selectedMaterial.hsn_code} · GST {selectedMaterial.gst_rate}% · Loc{' '}
                  {selectedMaterial.storage_location}
                </p>
              )}
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Quantity {selectedMaterial ? `(${selectedMaterial.uom})` : ''}
              </label>
              <input
                type="number"
                min="0.01"
                step="any"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Currency
              </label>
              <select
                value={currency}
                onChange={(e) => handleCurrencyChange(e.target.value as Currency)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
              >
                {CURRENCIES.map((cur) => (
                  <option key={cur} value={cur}>
                    {cur} ({cur === 'INR' ? '₹' : '$'})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Est. Unit Price ({currency})
              </label>
              <input
                type="number"
                min="0.01"
                step="any"
                required
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Priority
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TicketPriority)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-9">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Business Justification
              </label>
              <input
                type="text"
                required
                value={justification}
                onChange={(e) => setJustification(e.target.value)}
                placeholder="Explain operational impact, production schedule, or project code"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
              />
            </div>
          </div>

          {/* Live tax & threshold readout bar */}
          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600 font-mono tabular-nums">
              <span>
                Est. Incl. GST ({estimatedCalc.gstRate}%):{' '}
                <strong className="text-slate-900">
                  {formatCurrency(estimatedCalc.grand, currency)}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                INR Equiv.:{' '}
                <strong className="text-slate-900">
                  {formatINR(estimatedCalc.inrEq)}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  estimatedCalc.inrEq > DIRECTOR_THRESHOLD_INR
                    ? 'text-indigo-700 font-medium'
                    : 'text-emerald-700 font-medium'
                }
              >
                {estimatedCalc.inrEq > DIRECTOR_THRESHOLD_INR
                  ? 'Will require Tier 2 Director Approval (> ₹50,000)'
                  : 'Eligible for Tier 1 Manager Approval (≤ ₹50,000)'}
              </span>
            </div>

            <button
              type="submit"
              disabled={submitting || !materialId}
              className="px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {submitting ? 'Submitting Ticket...' : 'Submit Material Ticket'}
            </button>
          </div>
        </form>
      </section>

      {/* Ticket Queue Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Material Request Tickets ({filteredTickets.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {canConvert
                ? 'Convert open tickets into Purchase Requisitions with one click.'
                : 'Sign in as Department Manager or System Admin to convert open tickets to PRs.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              {(['ALL', 'Open', 'Converted to PR'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === tab
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab === 'ALL' ? 'All Tickets' : tab}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, subject, MM..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md w-56 focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
              />
            </div>
          </div>
        </div>

        {filteredTickets.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-slate-500">
            No material request tickets match your current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 px-6">Ticket ID</th>
                  <th className="py-3 px-4">Subject &amp; Department</th>
                  <th className="py-3 px-4">Material &amp; Qty</th>
                  <th className="py-3 px-4 text-right">Est. Value (Excl. GST)</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Workflow Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredTickets.map((t) => {
                  const estSubtotal = t.quantity * t.estimated_unit_price;
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-6 align-top">
                        <div className="font-mono font-semibold text-slate-900">
                          {t.ticket_number}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                          {formatDateTime(t.created_at)}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 align-top max-w-xs">
                        <div className="font-medium text-slate-900">{t.subject}</div>
                        <div className="text-slate-500 mt-0.5">
                          {t.department} · {t.justification}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <div className="font-mono font-medium text-slate-900">
                          {t.mm_code}
                        </div>
                        <div className="text-slate-600 mt-0.5 truncate max-w-[200px]">
                          {t.material_name}
                        </div>
                        <div className="font-mono tabular-nums text-slate-500 mt-0.5">
                          {t.quantity} {t.material_uom} · GST {t.gst_rate}%
                        </div>
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900">
                          {formatCurrency(estSubtotal, t.currency)}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {formatCurrency(t.estimated_unit_price, t.currency)} / {t.material_uom}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <StatusBadge status={t.priority} />
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <StatusBadge status={t.status} />
                        {t.linked_pr_number && (
                          <div className="font-mono text-[11px] text-slate-600 mt-1">
                            → {t.linked_pr_number}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-6 align-top text-right">
                        {t.status === 'Open' ? (
                          canConvert ? (
                            <button
                              type="button"
                              disabled={convertingId === t.id}
                              onClick={() => handleConvertToPr(t)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                            >
                              <ArrowRightCircle className="w-3.5 h-3.5" />
                              {convertingId === t.id ? 'Converting...' : 'Convert to PR'}
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              Manager / Procurement only
                            </span>
                          )
                        ) : (
                          <span className="text-[11px] text-slate-500 font-mono">
                            Linked to {t.linked_pr_number}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
