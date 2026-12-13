import { useMemo, useState, type FormEvent } from 'react';
import { FileDown, FileText, Lock, Mail, X } from 'lucide-react';
import type {
  EmailRule,
  PurchaseOrder,
  PurchaseRequisition,
  UserRole,
  Vendor,
} from '../../types/erp';
import { formatCurrency, formatDate, formatINR } from '../../lib/api';
import { createPurchaseOrder, sendDocumentEmail } from '../../lib/firestoreErp';
import { exportPurchaseOrderPdf } from '../../lib/pdfExport';
import { StatusBadge } from '../StatusBadge';

interface PurchaseOrdersViewProps {
  userId: string;
  activeRole: UserRole;
  requisitions: PurchaseRequisition[];
  vendors: Vendor[];
  purchaseOrders: PurchaseOrder[];
  emailRules: EmailRule[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export function PurchaseOrdersView({
  userId,
  activeRole,
  requisitions,
  vendors,
  purchaseOrders,
  emailRules,
  onRefresh,
  onNotify,
}: PurchaseOrdersViewProps) {
  const readyPrs = useMemo(
    () =>
      requisitions.filter(
        (pr) => pr.status === 'Approved' && !pr.converted_po_number
      ),
    [requisitions]
  );

  const [selectedPrId, setSelectedPrId] = useState<string>('');
  const [selectedVendorId, setSelectedVendorId] = useState<string>(
    vendors[0] ? vendors[0].id : ''
  );
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 10);
    return d.toISOString().slice(0, 10);
  });
  const [deliveryLocation, setDeliveryLocation] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [inspectPo, setInspectPo] = useState<PurchaseOrder | null>(null);
  const [emailingPoId, setEmailingPoId] = useState<string | null>(null);

  const handleEmailVendor = async (po: PurchaseOrder) => {
    setEmailingPoId(po.id);
    try {
      await sendDocumentEmail(
        userId,
        activeRole,
        'PO',
        po,
        po.vendor_email,
        `Official copy of ${po.po_number} dispatched from Purchase Order Register.`,
        emailRules
      );
      onNotify('success', `Automated PO email dispatched to ${po.vendor_email} for ${po.po_number}.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to email vendor.');
    } finally {
      setEmailingPoId(null);
    }
  };

  const canIssuePo = activeRole === 'System Admin';

  const activePrId = selectedPrId || (readyPrs[0] ? readyPrs[0].id : '');
  const selectedPr = useMemo(
    () => readyPrs.find((p) => p.id === activePrId) ?? null,
    [readyPrs, activePrId]
  );

  const selectedVendor = useMemo(
    () => vendors.find((v) => v.id === selectedVendorId) ?? null,
    [vendors, selectedVendorId]
  );

  const handleGeneratePo = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedPr || !selectedVendor) return;
    setSubmitting(true);
    try {
      const created = await createPurchaseOrder(
        userId,
        activeRole,
        selectedPr,
        selectedVendor,
        purchaseOrders,
        expectedDeliveryDate,
        deliveryLocation || selectedPr.storage_location,
        emailRules
      );
      onNotify(
        'success',
        `Official Purchase Order ${created.po_number} issued to ${created.vendor_name}.`
      );
      setSelectedPrId('');
      setDeliveryLocation('');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to issue PO.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* PO Generation Workbench */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="mb-5">
          <h2 className="text-base font-semibold text-slate-900">
            Generate Official Purchase Order (PO)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Convert fully approved Purchase Requisitions into GST-compliant Purchase Orders bound to a registered Vendor GSTIN.
          </p>
        </div>

        {!canIssuePo ? (
          <div className="flex items-center gap-3 p-4 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600">
            <Lock className="w-4 h-4 text-slate-400 shrink-0" />
            <span>
              Purchase Order issuance is restricted to <strong>System Admin</strong>. Sign in as System Admin to issue POs.
            </span>
          </div>
        ) : readyPrs.length === 0 ? (
          <div className="p-5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600">
            All approved Purchase Requisitions have already been converted into Purchase Orders. Approve a pending PR in the{' '}
            <strong>Requisitions &amp; Approvals</strong> module to generate a new PO.
          </div>
        ) : (
          <form onSubmit={handleGeneratePo} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-5">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Approved Purchase Requisition
                </label>
                <select
                  required
                  value={activePrId}
                  onChange={(e) => {
                    setSelectedPrId(e.target.value);
                    const nextPr = readyPrs.find((p) => String(p.id) === e.target.value);
                    if (nextPr) {
                      setDeliveryLocation(nextPr.storage_location);
                      const matchingVendor = vendors.find(
                        (v) => v.currency === nextPr.currency
                      );
                      if (matchingVendor) {
                        setSelectedVendorId(String(matchingVendor.id));
                      }
                    }
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                >
                  {readyPrs.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.pr_number} — {pr.mm_code} ({pr.quantity} {pr.material_uom} ·{' '}
                      {formatCurrency(pr.grand_total, pr.currency)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Registered Vendor (with GSTIN)
                </label>
                <select
                  required
                  value={selectedVendorId}
                  onChange={(e) => setSelectedVendorId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                >
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.currency} · {v.gstin})
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Expected Delivery Date
                </label>
                <input
                  type="date"
                  required
                  value={expectedDeliveryDate}
                  onChange={(e) => setExpectedDeliveryDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
              </div>
            </div>

            {selectedPr && selectedVendor && (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
                <div>
                  <div className="text-slate-500">Material &amp; HSN</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {selectedPr.mm_code} · HSN {selectedPr.hsn_code}
                  </div>
                  <div className="text-slate-600 mt-0.5 truncate">
                    {selectedPr.material_name}
                  </div>
                </div>

                <div>
                  <div className="text-slate-500">Vendor GSTIN &amp; Terms</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {selectedVendor.gstin}
                  </div>
                  <div className="text-slate-600 mt-0.5">
                    {selectedVendor.payment_terms} · {selectedVendor.location}
                  </div>
                </div>

                <div>
                  <div className="text-slate-500">Delivery Warehouse</div>
                  <input
                    type="text"
                    value={deliveryLocation || selectedPr.storage_location}
                    onChange={(e) => setDeliveryLocation(e.target.value)}
                    className="mt-1 w-full px-2.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                  />
                </div>

                <div className="md:text-right font-mono tabular-nums">
                  <div className="text-slate-500 font-sans">PO Grand Total</div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5">
                    {formatCurrency(selectedPr.grand_total, selectedPr.currency)}
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    GST {selectedPr.gst_rate}% incl. · {formatINR(selectedPr.inr_equivalent_total)}
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting || !selectedPr || !selectedVendor}
                className="px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
              >
                {submitting ? 'Issuing Purchase Order...' : 'Issue Official Purchase Order'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Official PO Register */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            Purchase Order Register ({purchaseOrders.length})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            All open and audited closed Purchase Orders bound to MM Codes, HSN tax slabs, and Vendor GSTINs
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-3 px-6">PO / PR Reference</th>
                <th className="py-3 px-4">Vendor &amp; GSTIN</th>
                <th className="py-3 px-4">Material &amp; HSN</th>
                <th className="py-3 px-4 text-right">Grand Total</th>
                <th className="py-3 px-4">Expected Delivery</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-6 text-right">Document</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {purchaseOrders.map((po) => (
                <tr key={po.id} className="hover:bg-slate-50/70">
                  <td className="py-3.5 px-6 align-top">
                    <div className="font-mono font-semibold text-slate-900">
                      {po.po_number}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                      Ref {po.pr_number}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 align-top">
                    <div className="font-medium text-slate-900">{po.vendor_name}</div>
                    <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                      {po.vendor_gstin} · {po.vendor_payment_terms}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 align-top">
                    <div className="font-mono font-medium text-slate-900">
                      {po.mm_code} · HSN {po.hsn_code}
                    </div>
                    <div className="text-slate-600 mt-0.5 max-w-[220px] truncate">
                      {po.material_name}
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-slate-500 mt-0.5">
                      {po.quantity} {po.material_uom} · GST {po.gst_rate}%
                    </div>
                  </td>
                  <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums">
                    <div className="font-semibold text-slate-900">
                      {formatCurrency(po.grand_total, po.currency)}
                    </div>
                    {po.currency === 'USD' && (
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        ≈ {formatINR(po.inr_equivalent_total)}
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-4 align-top font-mono tabular-nums text-slate-700">
                    <div>{formatDate(po.expected_delivery_date)}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {po.delivery_location}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 align-top">
                    <StatusBadge status={po.status} />
                  </td>
                  <td className="py-3.5 px-6 align-top text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setInspectPo(po)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Inspect
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          exportPurchaseOrderPdf(po);
                          onNotify('success', `Downloaded official ${po.po_number}.pdf`);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0070F2] bg-sky-50 hover:bg-sky-100 rounded-md transition-colors whitespace-nowrap"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        PDF
                      </button>
                      <button
                        type="button"
                        disabled={emailingPoId === po.id}
                        onClick={() => handleEmailVendor(po)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                        title={`Email ${po.vendor_email}`}
                      >
                        <Mail className="w-3.5 h-3.5" />
                        {emailingPoId === po.id ? 'Sending' : 'Email'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Official PO Document Inspection Modal */}
      {inspectPo && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Purchase Order ${inspectPo.po_number}`}
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full overflow-hidden shadow-xl">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <div className="text-xs text-slate-300">Official Purchase Order</div>
                <div className="font-mono text-base font-semibold mt-0.5">
                  {inspectPo.po_number}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectPo(null)}
                className="p-1.5 text-slate-300 hover:text-white rounded"
                aria-label="Close PO document"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-xs">
              <div className="grid grid-cols-2 gap-6 pb-4 border-b border-slate-200">
                <div>
                  <div className="text-slate-500 mb-1">Vendor Details</div>
                  <div className="text-sm font-semibold text-slate-900">
                    {inspectPo.vendor_name}
                  </div>
                  <div className="font-mono text-slate-700 mt-1">
                    GSTIN: {inspectPo.vendor_gstin}
                  </div>
                  <div className="text-slate-600 mt-0.5">
                    {inspectPo.vendor_email} · {inspectPo.vendor_location}
                  </div>
                  <div className="text-slate-600 mt-0.5">
                    Payment Terms: {inspectPo.vendor_payment_terms}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-slate-500 font-sans mb-1">Order Metadata</div>
                  <div>PR Ref: {inspectPo.pr_number}</div>
                  <div className="mt-0.5">Issued: {formatDate(inspectPo.created_at)}</div>
                  <div className="mt-0.5">
                    Delivery ETA: {formatDate(inspectPo.updated_eta || inspectPo.expected_delivery_date)}
                  </div>
                  <div className="mt-0.5">Ship To: {inspectPo.delivery_location}</div>
                </div>
              </div>

              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">MM Code &amp; Description</th>
                    <th className="py-2">HSN</th>
                    <th className="py-2 text-right">Qty</th>
                    <th className="py-2 text-right">Unit Rate</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="font-mono tabular-nums">
                  <tr className="border-b border-slate-100">
                    <td className="py-3 font-sans">
                      <div className="font-mono font-semibold text-slate-900">
                        {inspectPo.mm_code}
                      </div>
                      <div className="text-slate-700">{inspectPo.material_name}</div>
                    </td>
                    <td className="py-3 text-slate-700">{inspectPo.hsn_code}</td>
                    <td className="py-3 text-right">
                      {inspectPo.quantity} {inspectPo.material_uom}
                    </td>
                    <td className="py-3 text-right">
                      {formatCurrency(inspectPo.unit_price, inspectPo.currency)}
                    </td>
                    <td className="py-3 text-right font-semibold text-slate-900">
                      {formatCurrency(inspectPo.subtotal, inspectPo.currency)}
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="flex justify-end">
                <div className="w-72 space-y-1.5 font-mono tabular-nums">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal</span>
                    <span>{formatCurrency(inspectPo.subtotal, inspectPo.currency)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>GST ({inspectPo.gst_rate}%)</span>
                    <span>{formatCurrency(inspectPo.gst_amount, inspectPo.currency)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-semibold text-slate-900 pt-2 border-t border-slate-200">
                    <span>Grand Total ({inspectPo.currency})</span>
                    <span>{formatCurrency(inspectPo.grand_total, inspectPo.currency)}</span>
                  </div>
                  {inspectPo.currency === 'USD' && (
                    <div className="flex justify-between text-[11px] text-slate-500">
                      <span>INR Equiv. (@ ₹{inspectPo.fx_rate_used.toFixed(2)})</span>
                      <span>{formatINR(inspectPo.inr_equivalent_total)}</span>
                    </div>
                  )}
                </div>
              </div>

              {inspectPo.eway_bill_number && (
                <div className="pt-3 border-t border-slate-200 flex flex-wrap justify-between gap-2 text-slate-600 font-mono">
                  <span>e-Way Bill: {inspectPo.eway_bill_number}</span>
                  <span>
                    Carrier: {inspectPo.transporter_name || '—'} · AWB:{' '}
                    {inspectPo.awb_number || '—'}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={emailingPoId === inspectPo.id}
                  onClick={() => handleEmailVendor(inspectPo)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md"
                >
                  <Mail className="w-3.5 h-3.5" />
                  {emailingPoId === inspectPo.id ? 'Sending...' : 'Email Vendor'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportPurchaseOrderPdf(inspectPo);
                    onNotify('success', `Downloaded official ${inspectPo.po_number}.pdf`);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] rounded-md"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => setInspectPo(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
