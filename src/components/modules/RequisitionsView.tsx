import { useMemo, useState, type FormEvent } from 'react';
import { CheckCircle2, FileDown, Lock, Plus, XCircle } from 'lucide-react';
import {
  CURRENCIES,
  DEPARTMENTS,
  DIRECTOR_THRESHOLD_INR,
  PLANT_CODES,
  type Currency,
  type EmailRule,
  type Material,
  type PurchaseRequisition,
  type UserRole,
} from '../../types/erp';
import { formatCurrency, formatDate, formatDateTime, formatINR } from '../../lib/api';
import {
  createPurchaseRequisition,
  reviewPurchaseRequisition,
} from '../../lib/firestoreErp';
import { exportRequisitionPdf } from '../../lib/pdfExport';
import { StatusBadge } from '../StatusBadge';

interface RequisitionsViewProps {
  userId: string;
  activeRole: UserRole;
  materials: Material[];
  requisitions: PurchaseRequisition[];
  emailRules: EmailRule[];
  fxRate: number;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export function RequisitionsView({
  userId,
  activeRole,
  materials,
  requisitions,
  emailRules,
  fxRate,
  onRefresh,
  onNotify,
}: RequisitionsViewProps) {
  const getDefaultDeliveryDate = () => {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return d.toISOString().slice(0, 10);
  };

  const [showCreate, setShowCreate] = useState(false);
  const [department, setDepartment] = useState<string>(DEPARTMENTS[0]);
  const [materialId, setMaterialId] = useState<string>(
    materials[0] ? materials[0].id : ''
  );
  const [plantCode, setPlantCode] = useState<string>(PLANT_CODES[0]);
  const [storageLocation, setStorageLocation] = useState<string>(
    materials[0] ? materials[0].storage_location : 'WH-PUN-RAW1'
  );
  const [deliveryDate, setDeliveryDate] = useState<string>(() => getDefaultDeliveryDate());
  const [quantity, setQuantity] = useState('1');
  const [currency, setCurrency] = useState<Currency>('INR');
  const [unitPrice, setUnitPrice] = useState(
    materials[0] ? String(materials[0].standard_price_inr) : '0'
  );
  const [justification, setJustification] = useState('');
  const [creating, setCreating] = useState(false);

  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [reviewComments, setReviewComments] = useState<Record<string, string>>({});
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  const selectedMaterial = useMemo(
    () => materials.find((m) => m.id === materialId) ?? null,
    [materials, materialId]
  );

  const calc = useMemo(() => {
    const qty = Number(quantity) || 0;
    const price = Number(unitPrice) || 0;
    const gstRate = selectedMaterial?.gst_rate ?? 0;
    const subtotal = qty * price;
    const gstAmount = (subtotal * gstRate) / 100;
    const grandTotal = subtotal + gstAmount;
    const inrEquiv = currency === 'USD' ? grandTotal * fxRate : grandTotal;
    return { subtotal, gstRate, gstAmount, grandTotal, inrEquiv };
  }, [quantity, unitPrice, selectedMaterial, currency, fxRate]);

  const storageLocationOptions = useMemo(() => {
    const defaults = [
      'WH-PUN-RAW1',
      'WH-BLR-IT02',
      'WH-PUN-MRO1',
      'WH-CHN-PKG1',
      'WH-JAM-STR1',
    ];
    return Array.from(
      new Set([
        ...materials.map((m) => m.storage_location).filter(Boolean),
        ...defaults,
      ])
    );
  }, [materials]);

  const handleMaterialChange = (newId: string) => {
    setMaterialId(newId);
    const mat = materials.find((m) => m.id === newId);
    if (mat) {
      setStorageLocation(mat.storage_location);
      setUnitPrice(
        currency === 'USD'
          ? (mat.standard_price_inr / fxRate).toFixed(2)
          : String(mat.standard_price_inr)
      );
    }
  };

  const handleCurrencyChange = (nextCurrency: Currency) => {
    setCurrency(nextCurrency);
    if (selectedMaterial) {
      setUnitPrice(
        nextCurrency === 'USD'
          ? (selectedMaterial.standard_price_inr / fxRate).toFixed(2)
          : String(selectedMaterial.standard_price_inr)
      );
    }
  };

  const handleCreatePr = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const created = await createPurchaseRequisition(
        userId,
        activeRole,
        requisitions,
        materials,
        fxRate,
        emailRules,
        {
          department,
          material_id: materialId,
          plant_code: plantCode,
          storage_location: storageLocation,
          delivery_date: deliveryDate,
          quantity: Number(quantity),
          currency,
          unit_price: Number(unitPrice),
          justification,
        }
      );
      onNotify(
        'success',
        `Purchase Requisition ${created.pr_number} created and routed to Department Manager.`
      );
      setPlantCode(PLANT_CODES[0]);
      setStorageLocation(selectedMaterial?.storage_location ?? 'WH-PUN-RAW1');
      setDeliveryDate(getDefaultDeliveryDate());
      setJustification('');
      setShowCreate(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to create PR.');
    } finally {
      setCreating(false);
    }
  };

  const handleReview = async (
    pr: PurchaseRequisition,
    decision: 'approve' | 'reject'
  ) => {
    const comment = (reviewComments[pr.id] ?? '').trim();
    if (comment.length < 4) {
      onNotify(
        'error',
        'Please enter a review comment (minimum 4 characters) before approving or rejecting.'
      );
      return;
    }

    setReviewingId(pr.id);
    try {
      const updated = await reviewPurchaseRequisition(
        userId,
        activeRole,
        pr,
        decision,
        comment,
        emailRules
      );
      if (decision === 'reject') {
        onNotify('success', `${updated.pr_number} marked as Rejected and locked.`);
      } else if (updated.status === 'Pending Director Approval') {
        onNotify(
          'success',
          `${updated.pr_number} approved by Manager (> ₹50,000) and escalated to Director.`
        );
      } else {
        onNotify(
          'success',
          `${updated.pr_number} fully Approved and locked for PO generation.`
        );
      }
      setReviewComments((prev) => {
        const next = { ...prev };
        delete next[pr.id];
        return next;
      });
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Review action failed.');
    } finally {
      setReviewingId(null);
    }
  };

  const filteredPrs = useMemo(() => {
    if (statusFilter === 'ALL') return requisitions;
    return requisitions.filter((pr) => pr.status === statusFilter);
  }, [requisitions, statusFilter]);

  const canReviewPr = (pr: PurchaseRequisition): { allowed: boolean; hint: string } => {
    if (pr.is_locked === 1 || pr.status === 'Approved' || pr.status === 'Rejected') {
      return { allowed: false, hint: 'Locked after final decision' };
    }
    if (pr.status === 'Pending Manager Approval') {
      if (activeRole === 'Department Manager' || activeRole === 'System Admin') {
        return { allowed: true, hint: 'Tier 1 Manager Review' };
      }
      return {
        allowed: false,
        hint: 'Sign in as Department Manager to perform Tier 1 review',
      };
    }
    if (pr.status === 'Pending Director Approval') {
      if (activeRole === 'Director') {
        return { allowed: true, hint: 'Tier 2 Director Final Sign-off' };
      }
      return {
        allowed: false,
        hint: 'Strict Rule: Only Director can approve > ₹50,000 PRs',
      };
    }
    return { allowed: false, hint: '' };
  };

  return (
    <div className="space-y-6">
      {/* Top Policy Strip + Create Toggle */}
      <div className="bg-white border border-slate-200 rounded-lg px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            2-Tier Purchase Requisition Approval Engine
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Tier 1 (Department Manager): Final approval up to ₹50,000 · Tier 2 (Director): Mandatory final sign-off above ₹50,000 (FX: 1 USD = ₹{fxRate.toFixed(2)})
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreate((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          {showCreate ? 'Close PR Form' : 'Create Standalone PR'}
        </button>
      </div>

      {/* Standalone PR Creation Panel */}
      {showCreate && (
        <section className="bg-white border border-slate-200 rounded-lg p-6">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">
            New Purchase Requisition (Auto GST &amp; Dual-Currency Computation)
          </h3>

          <form onSubmit={handleCreatePr} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-4">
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
                      {m.mm_code} — {m.name} ({m.gst_rate}% GST)
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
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
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Plant Code
                </label>
                <input
                  type="text"
                  list="tata-plant-codes"
                  required
                  value={plantCode}
                  onChange={(e) => setPlantCode(e.target.value.toUpperCase())}
                  placeholder="e.g. PLT-PUN-01"
                  className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
                <datalist id="tata-plant-codes">
                  {PLANT_CODES.map((code) => (
                    <option key={code} value={code} />
                  ))}
                </datalist>
              </div>

              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Storage Location
                </label>
                <input
                  type="text"
                  list="tata-storage-locations"
                  required
                  value={storageLocation}
                  onChange={(e) => setStorageLocation(e.target.value.toUpperCase())}
                  placeholder="e.g. WH-PUN-RAW1"
                  className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
                <datalist id="tata-storage-locations">
                  {storageLocationOptions.map((loc) => (
                    <option key={loc} value={loc} />
                  ))}
                </datalist>
              </div>

              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Delivery Date
                </label>
                <input
                  type="date"
                  required
                  value={deliveryDate}
                  onChange={(e) => setDeliveryDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Currency
                </label>
                <select
                  value={currency}
                  onChange={(e) => handleCurrencyChange(e.target.value as Currency)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c} ({c === 'INR' ? '₹' : '$'})
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Unit Price ({currency})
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

              <div className="md:col-span-7">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Business Justification
                </label>
                <input
                  type="text"
                  required
                  value={justification}
                  onChange={(e) => setJustification(e.target.value)}
                  placeholder="Provide purchase justification, cost center project, or stock replenishment reason"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
              </div>
            </div>

            {/* Live Tax Calculation Summary */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-2 md:grid-cols-5 gap-4 text-xs font-mono tabular-nums">
              <div>
                <div className="text-slate-500 font-sans">Subtotal</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5">
                  {formatCurrency(calc.subtotal, currency)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 font-sans">GST ({calc.gstRate}%)</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5">
                  {formatCurrency(calc.gstAmount, currency)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 font-sans">Grand Total ({currency})</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5">
                  {formatCurrency(calc.grandTotal, currency)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 font-sans">INR-Equivalent Total</div>
                <div className="text-sm font-semibold text-[#0070F2] mt-0.5">
                  {formatINR(calc.inrEquiv)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 font-sans">Approval Route</div>
                <div
                  className={`text-xs font-sans font-semibold mt-1 ${
                    calc.inrEquiv > DIRECTOR_THRESHOLD_INR
                      ? 'text-indigo-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {calc.inrEquiv > DIRECTOR_THRESHOLD_INR
                    ? 'Tier 1 + Tier 2 Director'
                    : 'Tier 1 Manager Only'}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md transition-colors"
              >
                {creating ? 'Submitting PR...' : 'Submit Purchase Requisition'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-200/70 rounded-lg w-fit">
        {[
          { key: 'ALL', label: `All PRs (${requisitions.length})` },
          {
            key: 'Pending Manager Approval',
            label: `Pending Manager (${requisitions.filter((r) => r.status === 'Pending Manager Approval').length})`,
          },
          {
            key: 'Pending Director Approval',
            label: `Pending Director (${requisitions.filter((r) => r.status === 'Pending Director Approval').length})`,
          },
          {
            key: 'Approved',
            label: `Approved (${requisitions.filter((r) => r.status === 'Approved').length})`,
          },
          {
            key: 'Rejected',
            label: `Rejected (${requisitions.filter((r) => r.status === 'Rejected').length})`,
          },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setStatusFilter(tab.key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              statusFilter === tab.key
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* PR Approval Cards List (Flat single-elevation with hairline dividers) */}
      {filteredPrs.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-12 text-center text-xs text-slate-500">
          No Purchase Requisitions in this queue.
        </div>
      ) : (
        <div className="space-y-4">
          {filteredPrs.map((pr) => {
            const access = canReviewPr(pr);
            const isHighValue = pr.inr_equivalent_total > DIRECTOR_THRESHOLD_INR;

            return (
              <article
                key={pr.id}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden"
              >
                {/* Header Row */}
                <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-mono text-sm font-semibold text-slate-900">
                      {pr.pr_number}
                    </span>
                    <StatusBadge status={pr.status} />
                    {pr.is_locked === 1 && (
                      <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                        <Lock className="w-3 h-3" />
                        Locked
                      </span>
                    )}
                    <span className="text-xs text-slate-500">
                      {pr.department}
                      {pr.ticket_number ? ` · Ref ${pr.ticket_number}` : ''}
                      {pr.converted_po_number ? ` · PO ${pr.converted_po_number}` : ''}
                      {pr.sap_pr_number ? ` · SAP PR ${pr.sap_pr_number}` : ''}
                    </span>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-sm font-semibold text-slate-900">
                        {formatCurrency(pr.grand_total, pr.currency)}
                      </div>
                      <div className="text-xs text-slate-500">
                        INR Equiv.: <strong className="text-slate-800">{formatINR(pr.inr_equivalent_total)}</strong>
                        {pr.currency === 'USD' ? ` @ ₹${pr.fx_rate_used.toFixed(2)}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        exportRequisitionPdf(pr);
                        onNotify('success', `Downloaded PR approval dossier ${pr.pr_number}.pdf`);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0070F2] bg-sky-50 hover:bg-sky-100 rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <FileDown className="w-3.5 h-3.5" />
                      PDF
                    </button>
                  </div>
                </div>

                {/* Body Grid */}
                <div className="px-6 py-4 grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-7 space-y-2 text-xs">
                    <div className="text-sm font-medium text-slate-900">
                      {pr.material_name}
                    </div>
                    <div className="font-mono text-slate-600 tabular-nums">
                      {pr.mm_code} · HSN {pr.hsn_code} · Qty {pr.quantity} {pr.material_uom} @{' '}
                      {formatCurrency(pr.unit_price, pr.currency)}
                    </div>
                    <div className="font-mono text-slate-600 tabular-nums">
                      Plant <span className="text-slate-900 font-medium">{pr.plant_code || '—'}</span>
                      {' · '}
                      Storage{' '}
                      <span className="text-slate-900 font-medium">
                        {pr.storage_location || '—'}
                      </span>
                      {' · '}
                      Delivery Date{' '}
                      <span className="text-slate-900 font-medium">
                        {pr.delivery_date ? formatDate(pr.delivery_date) : '—'}
                      </span>
                    </div>
                    <div className="font-mono text-slate-500 tabular-nums">
                      Subtotal {formatCurrency(pr.subtotal, pr.currency)} + GST ({pr.gst_rate}%){' '}
                      {formatCurrency(pr.gst_amount, pr.currency)} ={' '}
                      <span className="text-slate-900 font-medium">
                        {formatCurrency(pr.grand_total, pr.currency)}
                      </span>
                    </div>
                    <p className="text-slate-600 pt-1">
                      <span className="font-medium text-slate-700">Justification:</span>{' '}
                      {pr.justification}
                    </p>
                    <div className="text-[11px] text-slate-500 pt-1">
                      Routing Rule:{' '}
                      <span
                        className={
                          isHighValue
                            ? 'text-indigo-700 font-medium'
                            : 'text-emerald-700 font-medium'
                        }
                      >
                        {isHighValue
                          ? 'High-Value (> ₹50,000) — Requires Manager + Director Approval'
                          : 'Standard (≤ ₹50,000) — Manager Final Approval'}
                      </span>{' '}
                      · Raised by {pr.created_by_role} on {formatDateTime(pr.created_at)}
                    </div>
                  </div>

                  {/* Audit Trail & Review Actions */}
                  <div className="lg:col-span-5 flex flex-col justify-between gap-3 border-t lg:border-t-0 lg:border-l border-slate-100 pt-4 lg:pt-0 lg:pl-6">
                    <div className="space-y-2 text-xs">
                      {pr.manager_comment && (
                        <div>
                          <div className="font-medium text-slate-700">
                            Tier 1 Manager Review ·{' '}
                            <span className="font-mono text-[11px] text-slate-500 font-normal">
                              {formatDateTime(pr.manager_reviewed_at)}
                            </span>
                          </div>
                          <p className="text-slate-600 mt-0.5">{pr.manager_comment}</p>
                        </div>
                      )}
                      {pr.director_comment && (
                        <div>
                          <div className="font-medium text-indigo-800">
                            Tier 2 Director Sign-off ·{' '}
                            <span className="font-mono text-[11px] text-slate-500 font-normal">
                              {formatDateTime(pr.director_reviewed_at)}
                            </span>
                          </div>
                          <p className="text-slate-600 mt-0.5">{pr.director_comment}</p>
                        </div>
                      )}
                    </div>

                    {access.allowed ? (
                      <div className="space-y-2.5 pt-2">
                        <label className="block text-xs font-medium text-slate-700">
                          {access.hint} — Mandatory Review Comment
                        </label>
                        <textarea
                          rows={2}
                          value={reviewComments[pr.id] ?? ''}
                          onChange={(e) =>
                            setReviewComments((prev) => ({
                              ...prev,
                              [pr.id]: e.target.value,
                            }))
                          }
                          placeholder="Enter approval rationale or rejection reason..."
                          className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={reviewingId === pr.id}
                            onClick={() => handleReview(pr, 'approve')}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {pr.status === 'Pending Manager Approval' && isHighValue
                              ? 'Approve & Route to Director'
                              : 'Grant Final Approval'}
                          </button>
                          <button
                            type="button"
                            disabled={reviewingId === pr.id}
                            onClick={() => handleReview(pr, 'reject')}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-slate-500 pt-2">
                        {access.hint}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
