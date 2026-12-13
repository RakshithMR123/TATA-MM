import { useMemo, useState, type FormEvent } from 'react';
import { CheckCircle2, FileDown, Lock } from 'lucide-react';
import type { EmailRule, PurchaseOrder, UserRole } from '../../types/erp';
import { formatCurrency, formatDateTime } from '../../lib/api';
import { closePoWithGrn } from '../../lib/firestoreErp';
import { exportGrnCertificatePdf } from '../../lib/pdfExport';
import { StatusBadge } from '../StatusBadge';

interface GrnClosureViewProps {
  userId: string;
  activeRole: UserRole;
  purchaseOrders: PurchaseOrder[];
  emailRules: EmailRule[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export function GrnClosureView({
  userId,
  activeRole,
  purchaseOrders,
  emailRules,
  onRefresh,
  onNotify,
}: GrnClosureViewProps) {
  const openPos = useMemo(
    () => purchaseOrders.filter((po) => po.status === 'Open'),
    [purchaseOrders]
  );
  const closedPos = useMemo(
    () => purchaseOrders.filter((po) => po.status === 'Closed'),
    [purchaseOrders]
  );

  const [selectedPoId, setSelectedPoId] = useState<string>('');
  const activePoId = selectedPoId || (openPos[0] ? openPos[0].id : '');
  const selectedPo = useMemo(
    () => openPos.find((p) => p.id === activePoId) ?? null,
    [openPos, activePoId]
  );

  const [receivedQty, setReceivedQty] = useState<string>('');
  const [vendorInvoiceNo, setVendorInvoiceNo] = useState<string>('');
  const [threeWayMatch, setThreeWayMatch] = useState<boolean>(false);
  const [settlementNotes, setSettlementNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  const canClose = activeRole === 'System Admin';

  const effectiveReceivedQty =
    receivedQty !== ''
      ? receivedQty
      : selectedPo
        ? String(selectedPo.quantity)
        : '';

  const variance = useMemo(() => {
    if (!selectedPo) return null;
    const rec = Number(effectiveReceivedQty);
    if (!Number.isFinite(rec)) return null;
    return rec - selectedPo.quantity;
  }, [selectedPo, effectiveReceivedQty]);

  const handleClosePo = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedPo) return;
    setSubmitting(true);
    try {
      const closed = await closePoWithGrn(
        userId,
        activeRole,
        selectedPo,
        purchaseOrders,
        {
          received_quantity: Number(effectiveReceivedQty),
          vendor_invoice_number: vendorInvoiceNo,
          three_way_match: threeWayMatch,
          settlement_notes: settlementNotes,
        },
        emailRules
      );
      onNotify(
        'success',
        `${closed.grn_number} posted. ${closed.po_number} is now Closed and permanently locked.`
      );
      setSelectedPoId('');
      setReceivedQty('');
      setVendorInvoiceNo('');
      setThreeWayMatch(false);
      setSettlementNotes('');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to close PO.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* GRN & 3-Way Match Form */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="mb-5">
          <h2 className="text-base font-semibold text-slate-900">
            Goods Receipt Note (GRN) &amp; Audited PO Closure
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Verify physical quantity received against the Purchase Order, confirm 3-Way Match with the Vendor GST Invoice, and permanently close &amp; lock the PO.
          </p>
        </div>

        {!canClose ? (
          <div className="flex items-center gap-3 p-4 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600">
            <Lock className="w-4 h-4 text-slate-400 shrink-0" />
            <span>
              GRN posting and PO closure are restricted to <strong>System Admin</strong>.
            </span>
          </div>
        ) : openPos.length === 0 ? (
          <div className="p-5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600">
            All active Purchase Orders have been received and closed. Issue a new PO to record a Goods Receipt Note.
          </div>
        ) : (
          <form onSubmit={handleClosePo} className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-6">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Select Open Purchase Order
                </label>
                <select
                  required
                  value={activePoId}
                  onChange={(e) => {
                    setSelectedPoId(e.target.value);
                    const next = openPos.find((p) => String(p.id) === e.target.value);
                    setReceivedQty(next ? String(next.quantity) : '');
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                >
                  {openPos.map((po) => (
                    <option key={po.id} value={po.id}>
                      {po.po_number} — {po.mm_code} ({po.quantity} {po.material_uom} ·{' '}
                      {po.vendor_name})
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Physical Qty Received {selectedPo ? `(${selectedPo.material_uom})` : ''}
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  required
                  value={effectiveReceivedQty}
                  onChange={(e) => setReceivedQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
                {selectedPo && variance !== null && (
                  <p
                    className={`mt-1 text-[11px] font-mono tabular-nums ${
                      variance === 0
                        ? 'text-emerald-700'
                        : variance < 0
                          ? 'text-amber-700'
                          : 'text-indigo-700'
                    }`}
                  >
                    Ordered: {selectedPo.quantity} {selectedPo.material_uom} ·{' '}
                    {variance === 0
                      ? 'Exact match (0 variance)'
                      : variance < 0
                        ? `Short receipt (${variance} ${selectedPo.material_uom})`
                        : `Excess receipt (+${variance} ${selectedPo.material_uom})`}
                  </p>
                )}
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Vendor GST Invoice Number
                </label>
                <input
                  type="text"
                  required
                  value={vendorInvoiceNo}
                  onChange={(e) => setVendorInvoiceNo(e.target.value)}
                  placeholder="e.g., BPA-GST-2026-908"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
              </div>
            </div>

            {selectedPo && (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                <div>
                  <div className="text-slate-500">Vendor &amp; GSTIN</div>
                  <div className="font-medium text-slate-900 mt-0.5">
                    {selectedPo.vendor_name}
                  </div>
                  <div className="font-mono text-slate-600">{selectedPo.vendor_gstin}</div>
                </div>
                <div>
                  <div className="text-slate-500">Material &amp; HSN</div>
                  <div className="font-mono font-medium text-slate-900 mt-0.5">
                    {selectedPo.mm_code} · HSN {selectedPo.hsn_code}
                  </div>
                  <div className="text-slate-600 truncate">{selectedPo.material_name}</div>
                </div>
                <div>
                  <div className="text-slate-500">e-Way Bill Reference</div>
                  <div className="font-mono text-slate-900 mt-0.5 tabular-nums">
                    {selectedPo.eway_bill_number || 'Not recorded'}
                  </div>
                </div>
                <div className="md:text-right font-mono tabular-nums">
                  <div className="text-slate-500 font-sans">PO Value (Incl. GST)</div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5">
                    {formatCurrency(selectedPo.grand_total, selectedPo.currency)}
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Mandatory Final Settlement &amp; QC Inspection Notes
              </label>
              <textarea
                rows={2}
                required
                value={settlementNotes}
                onChange={(e) => setSettlementNotes(e.target.value)}
                placeholder="Confirm warehouse quality check, physical receipt condition, and AP invoice reconciliation..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-200">
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={threeWayMatch}
                  onChange={(e) => setThreeWayMatch(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-[#0070F2] focus:ring-[#0070F2]"
                />
                <span className="text-xs font-medium text-slate-800">
                  3-Way Match Confirmation: PO + GRN + Vendor GST Invoice matched
                </span>
              </label>

              <button
                type="submit"
                disabled={submitting || !threeWayMatch}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {submitting ? 'Posting GRN & Closing PO...' : 'Post GRN & Close PO Permanently'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Closed & Locked PO Archive */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            Audited Closed Purchase Orders ({closedPos.length})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Permanently locked Purchase Orders with verified Goods Receipt Notes, 3-Way Match, and closing audit stamps
          </p>
        </div>

        {closedPos.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-slate-500">
            No Purchase Orders have been closed yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 px-6">PO / GRN Number</th>
                  <th className="py-3 px-4">Vendor &amp; Invoice</th>
                  <th className="py-3 px-4">Qty Received</th>
                  <th className="py-3 px-4 text-right">Settled Total</th>
                  <th className="py-3 px-4">Settlement Notes</th>
                  <th className="py-3 px-4 text-right">Closed By &amp; Audit Stamp</th>
                  <th className="py-3 px-6 text-right">Certificate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {closedPos.map((po) => (
                  <tr key={po.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-6 align-top">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900">
                          {po.po_number}
                        </span>
                        <StatusBadge status="Closed" />
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 mt-1">
                        {po.grn_number} · Locked
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-top">
                      <div className="font-medium text-slate-900">{po.vendor_name}</div>
                      <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                        Inv: {po.vendor_invoice_number} · 3-Way Matched
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-top font-mono tabular-nums text-slate-800">
                      <div>
                        {po.received_quantity} / {po.quantity} {po.material_uom}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {po.mm_code}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatCurrency(po.grand_total, po.currency)}
                    </td>
                    <td className="py-3.5 px-4 align-top text-slate-600 max-w-xs">
                      {po.settlement_notes}
                    </td>
                    <td className="py-3.5 px-4 align-top text-right">
                      <div className="font-medium text-slate-800">{po.closed_by_role}</div>
                      <div className="font-mono tabular-nums text-[11px] text-slate-500 mt-0.5">
                        {formatDateTime(po.closed_at)}
                      </div>
                    </td>
                    <td className="py-3.5 px-6 align-top text-right">
                      <button
                        type="button"
                        onClick={() => {
                          exportGrnCertificatePdf(po);
                          onNotify('success', `Downloaded ${po.grn_number || po.po_number} closure certificate PDF.`);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0070F2] bg-sky-50 hover:bg-sky-100 rounded-md whitespace-nowrap"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        GRN PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
