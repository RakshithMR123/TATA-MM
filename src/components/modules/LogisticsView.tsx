import { useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import {
  DIRECTOR_THRESHOLD_INR,
  LOGISTICS_MILESTONES,
  type EmailRule,
  type PurchaseOrder,
  type UserRole,
} from '../../types/erp';
import { formatCurrency, formatDate } from '../../lib/api';
import { updatePoLogistics } from '../../lib/firestoreErp';
import { LogisticsStepper } from '../LogisticsStepper';
import { StatusBadge } from '../StatusBadge';

interface LogisticsViewProps {
  userId: string;
  activeRole: UserRole;
  purchaseOrders: PurchaseOrder[];
  emailRules: EmailRule[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

interface LogisticsFormState {
  stage: number;
  transporter: string;
  awb: string;
  eta: string;
  ewayBill: string;
}

export function LogisticsView({
  userId,
  activeRole,
  purchaseOrders,
  emailRules,
  onRefresh,
  onNotify,
}: LogisticsViewProps) {
  const openPos = purchaseOrders.filter((po) => po.status === 'Open');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formState, setFormState] = useState<LogisticsFormState>({
    stage: 1,
    transporter: '',
    awb: '',
    eta: '',
    ewayBill: '',
  });
  const [saving, setSaving] = useState(false);

  const canUpdate = activeRole === 'System Admin';

  const startEdit = (po: PurchaseOrder) => {
    setEditingId(po.id);
    setFormState({
      stage: po.logistics_stage,
      transporter: po.transporter_name ?? '',
      awb: po.awb_number ?? '',
      eta: po.updated_eta ?? po.expected_delivery_date,
      ewayBill: po.eway_bill_number ?? '',
    });
  };

  const handleSave = async (e: FormEvent, po: PurchaseOrder) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updatePoLogistics(
        userId,
        activeRole,
        po,
        {
          logistics_stage: formState.stage,
          transporter_name: formState.transporter,
          awb_number: formState.awb,
          updated_eta: formState.eta,
          eway_bill_number: formState.ewayBill,
        },
        emailRules
      );
      onNotify(
        'success',
        `Shipment milestone & compliance details updated for ${po.po_number}.`
      );
      setEditingId(null);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update logistics.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Material Shipment Tracking &amp; GST e-Way Bill Compliance
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Track live PO transit across 5 logistics milestones. Domestic INR shipments above ₹50,000 require a 12-digit GST e-Way Bill upon dispatch.
          </p>
        </div>
        {!canUpdate && (
          <div className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <Lock className="w-3.5 h-3.5" />
            Read-only for {activeRole}
          </div>
        )}
      </div>

      {openPos.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-700">
            No Open Purchase Orders currently in transit
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Issue a Purchase Order from an Approved PR to begin live shipment tracking.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {openPos.map((po) => {
            const isEditing = editingId === po.id;
            const requiresEway =
              po.currency === 'INR' && po.inr_equivalent_total > DIRECTOR_THRESHOLD_INR;

            return (
              <article
                key={po.id}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden"
              >
                {/* Header */}
                <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono text-sm font-semibold text-slate-900">
                        {po.po_number}
                      </span>
                      <StatusBadge
                        status={
                          po.eway_bill_number
                            ? 'e-Way Verified'
                            : requiresEway && po.logistics_stage >= 3
                              ? 'e-Way Required'
                              : po.currency === 'USD'
                                ? 'Import / Exempt'
                                : 'Not Dispatched'
                        }
                      />
                      <span className="text-xs text-slate-500">
                        {po.vendor_name} · GSTIN {po.vendor_gstin}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 font-mono tabular-nums">
                      {po.mm_code} — {po.material_name} ({po.quantity} {po.material_uom}) ·{' '}
                      {formatCurrency(po.grand_total, po.currency)}
                    </div>
                  </div>

                  {canUpdate && !isEditing && (
                    <button
                      type="button"
                      onClick={() => startEdit(po)}
                      className="px-3.5 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      Update Logistics &amp; e-Way Bill
                    </button>
                  )}
                </div>

                {/* Progress Bar & Shipment Telemetry */}
                <div className="px-6 py-5 space-y-5">
                  <LogisticsStepper currentStage={po.logistics_stage} />

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-slate-100 text-xs">
                    <div>
                      <div className="text-slate-500">Transporter / Carrier</div>
                      <div className="font-medium text-slate-900 mt-0.5">
                        {po.transporter_name || 'Not assigned yet'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">AWB / Docket Number</div>
                      <div className="font-mono text-slate-900 mt-0.5 tabular-nums">
                        {po.awb_number || '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">12-Digit GST e-Way Bill</div>
                      <div className="font-mono font-medium text-slate-900 mt-0.5 tabular-nums">
                        {po.eway_bill_number || '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Updated ETA / Ship To</div>
                      <div className="font-mono text-slate-900 mt-0.5 tabular-nums">
                        {formatDate(po.updated_eta || po.expected_delivery_date)} ·{' '}
                        {po.delivery_location}
                      </div>
                    </div>
                  </div>

                  {/* Inline Update Form */}
                  {isEditing && (
                    <form
                      onSubmit={(e) => handleSave(e, po)}
                      className="pt-5 border-t border-slate-200 space-y-4"
                    >
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                        <div className="md:col-span-4">
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Logistics Milestone
                          </label>
                          <select
                            value={formState.stage}
                            onChange={(e) =>
                              setFormState((s) => ({ ...s, stage: Number(e.target.value) }))
                            }
                            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                          >
                            {LOGISTICS_MILESTONES.map((m) => (
                              <option key={m.stage} value={m.stage}>
                                {m.stage}. {m.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="md:col-span-4">
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Transporter / Carrier Name
                          </label>
                          <input
                            type="text"
                            value={formState.transporter}
                            onChange={(e) =>
                              setFormState((s) => ({ ...s, transporter: e.target.value }))
                            }
                            placeholder="e.g., Blue Dart Surface Express"
                            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                          />
                        </div>

                        <div className="md:col-span-4">
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            AWB / Docket Tracking Number
                          </label>
                          <input
                            type="text"
                            value={formState.awb}
                            onChange={(e) =>
                              setFormState((s) => ({ ...s, awb: e.target.value }))
                            }
                            placeholder="e.g., BDX-884920144"
                            className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                        <div className="md:col-span-4">
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Updated ETA
                          </label>
                          <input
                            type="date"
                            value={formState.eta}
                            onChange={(e) =>
                              setFormState((s) => ({ ...s, eta: e.target.value }))
                            }
                            className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                          />
                        </div>

                        <div className="md:col-span-5">
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            12-Digit GST e-Way Bill Number{' '}
                            {requiresEway && formState.stage >= 3 ? '(Mandatory)' : '(Optional)'}
                          </label>
                          <input
                            type="text"
                            maxLength={12}
                            value={formState.ewayBill}
                            onChange={(e) =>
                              setFormState((s) => ({
                                ...s,
                                ewayBill: e.target.value.replace(/\D/g, '').slice(0, 12),
                              }))
                            }
                            placeholder="12 numeric digits, e.g., 341098276512"
                            className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                          />
                        </div>

                        <div className="md:col-span-3 flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={saving}
                            className="px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md whitespace-nowrap"
                          >
                            {saving ? 'Saving...' : 'Save Update'}
                          </button>
                        </div>
                      </div>
                    </form>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
