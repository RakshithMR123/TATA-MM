import {
  ArrowRight,
  CheckCircle2,
  Clock,
  FileDown,
  Mail,
  ShieldAlert,
  Ticket as TicketIcon,
  Truck,
} from 'lucide-react';
import type {
  AuditLog,
  DashboardSummary,
  ModuleKey,
  PurchaseOrder,
} from '../../types/erp';
import { formatCurrency, formatDate, formatDateTime, formatINR } from '../../lib/api';
import { exportAuditReportPdf, exportPurchaseOrderPdf } from '../../lib/pdfExport';
import { StatusBadge } from '../StatusBadge';
import { LogisticsStepper } from '../LogisticsStepper';

interface DashboardViewProps {
  kpis: DashboardSummary['kpis'];
  purchaseOrders: PurchaseOrder[];
  auditLogs: AuditLog[];
  fxRate: number;
  onNavigate: (module: ModuleKey) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export function DashboardView({
  kpis,
  purchaseOrders,
  auditLogs,
  fxRate,
  onNavigate,
  onNotify,
}: DashboardViewProps) {
  const activePos = purchaseOrders.filter((po) => po.status === 'Open');
  const recentAudit = auditLogs.slice(0, 7);

  const totalPipelineItems = Math.max(
    1,
    kpis.openTickets +
      kpis.pendingManagerPrs +
      kpis.pendingDirectorPrs +
      kpis.activeOpenPos +
      kpis.closedPos
  );

  const pipelineSegments = [
    {
      label: 'Open Tickets',
      count: kpis.openTickets,
      color: 'bg-slate-400',
      pct: (kpis.openTickets / totalPipelineItems) * 100,
    },
    {
      label: 'Tier 1 Manager PRs',
      count: kpis.pendingManagerPrs,
      color: 'bg-amber-500',
      pct: (kpis.pendingManagerPrs / totalPipelineItems) * 100,
    },
    {
      label: 'Tier 2 Director PRs',
      count: kpis.pendingDirectorPrs,
      color: 'bg-indigo-600',
      pct: (kpis.pendingDirectorPrs / totalPipelineItems) * 100,
    },
    {
      label: 'Active Open POs',
      count: kpis.activeOpenPos,
      color: 'bg-[#0070F2]',
      pct: (kpis.activeOpenPos / totalPipelineItems) * 100,
    },
    {
      label: 'Audited Closed POs',
      count: kpis.closedPos,
      color: 'bg-emerald-600',
      pct: (kpis.closedPos / totalPipelineItems) * 100,
    },
  ];

  const kpiCards: Array<{
    label: string;
    value: number;
    subtext: string;
    target: ModuleKey;
    icon: typeof TicketIcon;
    accentText: string;
    iconBg: string;
  }> = [
    {
      label: 'Open Tickets',
      value: kpis.openTickets,
      subtext: 'Ready for PR conversion',
      target: 'tickets',
      icon: TicketIcon,
      accentText: 'text-slate-900',
      iconBg: 'bg-slate-100 text-slate-700',
    },
    {
      label: 'PRs Pending Manager',
      value: kpis.pendingManagerPrs,
      subtext: 'Tier 1 review queue',
      target: 'requisitions',
      icon: Clock,
      accentText: kpis.pendingManagerPrs > 0 ? 'text-amber-700' : 'text-slate-900',
      iconBg: 'bg-amber-50 text-amber-700',
    },
    {
      label: 'High-Value PRs (> ₹50k)',
      value: kpis.pendingDirectorPrs,
      subtext:
        kpis.pendingDirectorValueInr > 0
          ? `${formatINR(kpis.pendingDirectorValueInr)} pending Director`
          : 'No Director backlog',
      target: 'requisitions',
      icon: ShieldAlert,
      accentText: kpis.pendingDirectorPrs > 0 ? 'text-indigo-700' : 'text-slate-900',
      iconBg: 'bg-indigo-50 text-indigo-700',
    },
    {
      label: 'Active Open POs',
      value: kpis.activeOpenPos,
      subtext:
        kpis.openPoValueInr > 0
          ? `${formatINR(kpis.openPoValueInr)} committed`
          : 'No active orders',
      target: 'logistics',
      icon: Truck,
      accentText: 'text-[#0070F2]',
      iconBg: 'bg-sky-50 text-[#0070F2]',
    },
    {
      label: 'Audited Closed POs',
      value: kpis.closedPos,
      subtext: '3-Way Match settled',
      target: 'grn',
      icon: CheckCircle2,
      accentText: 'text-emerald-700',
      iconBg: 'bg-emerald-50 text-emerald-700',
    },
  ];

  const getEwayStatus = (po: PurchaseOrder): string => {
    if (po.eway_bill_number) return 'e-Way Verified';
    if (po.currency === 'USD') return 'Import / Exempt';
    if (po.logistics_stage >= 3 && po.inr_equivalent_total > 50000) {
      return 'e-Way Required';
    }
    return 'Not Dispatched';
  };

  const handleExportExecutivePdf = () => {
    exportAuditReportPdf(auditLogs, kpis, fxRate);
    onNotify('success', 'Executive Compliance & Audit Report PDF downloaded.');
  };

  return (
    <div className="space-y-6">
      {/* Executive Command Summary Strip */}
      <section className="bg-[#0F172A] text-white rounded-lg border border-slate-800 px-6 py-5 flex flex-wrap items-center justify-between gap-6">
        <div className="space-y-1 max-w-xl">
          <h2 className="font-display text-lg font-semibold tracking-tight text-white">
            Procure-to-Pay Operations &amp; GST Compliance Overview
          </h2>
          <p className="text-xs text-slate-300 leading-relaxed">
            Real-time visibility across Material Master valuation, 2-tier approval governance (&gt; ₹50,000 Director control), live e-Way Bill transit, and automated email dispatches.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-6">
          <div className="text-right font-mono tabular-nums">
            <div className="text-[11px] font-sans text-slate-400">
              Active Committed Spend (INR)
            </div>
            <div className="text-base font-semibold text-white mt-0.5">
              {formatINR(kpis.openPoValueInr)}
            </div>
          </div>

          <div className="h-8 w-px bg-slate-700 hidden sm:block" aria-hidden="true" />

          <button
            type="button"
            onClick={() => onNavigate('emails')}
            className="text-right group"
          >
            <div className="text-[11px] text-slate-400 group-hover:text-slate-200 transition-colors flex items-center justify-end gap-1">
              <Mail className="w-3 h-3" />
              Automated Emails
            </div>
            <div className="font-mono tabular-nums text-base font-semibold text-sky-300 mt-0.5">
              {kpis.emailsDispatched} Dispatched
            </div>
          </button>

          <button
            type="button"
            onClick={handleExportExecutivePdf}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <FileDown className="w-4 h-4" />
            Export Executive PDF
          </button>
        </div>
      </section>

      {/* KPI Metric Strip */}
      <section aria-label="Key procurement indicators">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {kpiCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.label}
                type="button"
                onClick={() => onNavigate(card.target)}
                className="group text-left bg-white border border-slate-200 rounded-lg p-5 hover:border-slate-300 hover:shadow-xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0070F2]"
              >
                <div className="flex items-center justify-between gap-2 mb-3.5">
                  <span
                    className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 ${card.iconBg}`}
                  >
                    <Icon className="w-4 h-4" />
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-[#0070F2] group-hover:translate-x-0.5 transition-all shrink-0" />
                </div>
                <div className="text-xs font-medium text-slate-500">
                  {card.label}
                </div>
                <div
                  className={`mt-1 text-3xl font-semibold font-mono tabular-nums tracking-tight ${card.accentText}`}
                >
                  {card.value}
                </div>
                <p className="mt-2 text-xs text-slate-500 truncate tabular-nums">
                  {card.subtext}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* P2P Pipeline Distribution Bar */}
      <section className="bg-white border border-slate-200 rounded-lg px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-xs font-semibold text-slate-800">
            End-to-End Procure-to-Pay Document Distribution
          </h3>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            FX Basis: 1 USD = ₹{fxRate.toFixed(2)} · Tier 2 Director Rule &gt; ₹50,000
          </span>
        </div>

        <div className="h-2.5 w-full bg-slate-100 rounded-sm overflow-hidden flex">
          {pipelineSegments.map((seg) =>
            seg.count > 0 ? (
              <div
                key={seg.label}
                className={`${seg.color} h-full transition-all duration-300`}
                style={{ width: `${seg.pct}%` }}
                title={`${seg.label}: ${seg.count}`}
              />
            ) : null
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs text-slate-600">
          {pipelineSegments.map((seg) => (
            <div key={seg.label} className="flex items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-xs ${seg.color} shrink-0`} />
              <span>{seg.label}</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {seg.count}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Active PO Logistics & e-Way Bill Overview */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Active Purchase Orders &amp; Live Shipment Tracking
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Real-time transit milestones, 12-digit GST e-Way Bill status, and instant PO PDF export
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('logistics')}
            className="px-3.5 py-2 text-xs font-medium text-[#0070F2] bg-sky-50 hover:bg-sky-100 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            Open Logistics Tracker
          </button>
        </div>

        {activePos.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-700">
              No active open Purchase Orders right now
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Approve a Purchase Requisition and convert it into an official PO to track shipments here.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('purchase-orders')}
              className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] rounded-md transition-colors"
            >
              Go to PO Generation
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 px-6">PO &amp; Material</th>
                  <th className="py-3 px-4">Vendor &amp; GSTIN</th>
                  <th className="py-3 px-4 text-right">Order Total</th>
                  <th className="py-3 px-4">Shipment Stage</th>
                  <th className="py-3 px-4">e-Way Bill</th>
                  <th className="py-3 px-4 text-right">ETA</th>
                  <th className="py-3 px-6 text-right">Export</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {activePos.map((po) => {
                  const ewayStatus = getEwayStatus(po);
                  return (
                    <tr key={po.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-6 align-top">
                        <div className="font-mono text-xs font-semibold text-slate-900">
                          {po.po_number}
                        </div>
                        <div className="text-xs text-slate-700 mt-0.5 max-w-[220px] truncate">
                          {po.material_name}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                          {po.mm_code} · {po.quantity} {po.material_uom} · HSN {po.hsn_code}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <div className="text-xs font-medium text-slate-900">
                          {po.vendor_name}
                        </div>
                        <div className="text-xs text-slate-500 font-mono mt-0.5">
                          {po.vendor_gstin} · {po.vendor_payment_terms}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums">
                        <div className="text-xs font-semibold text-slate-900">
                          {formatCurrency(po.grand_total, po.currency)}
                        </div>
                        {po.currency === 'USD' && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            ≈ {formatINR(po.inr_equivalent_total)}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <LogisticsStepper currentStage={po.logistics_stage} compact />
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <StatusBadge status={ewayStatus} />
                        {po.eway_bill_number && (
                          <div className="font-mono text-[11px] text-slate-600 mt-1 tabular-nums">
                            {po.eway_bill_number}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right text-xs font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatDate(po.updated_eta || po.expected_delivery_date)}
                      </td>
                      <td className="py-3.5 px-6 align-top text-right">
                        <button
                          type="button"
                          onClick={() => {
                            exportPurchaseOrderPdf(po);
                            onNotify('success', `Downloaded ${po.po_number}.pdf`);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                          PDF
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recent System Audit Trail */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Recent System Audit Trail
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Immutable chronological record of approvals, email dispatches, shipments, and settlements
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('compliance')}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            View Full Audit Log
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-6">Timestamp</th>
                <th className="py-2.5 px-4">Document</th>
                <th className="py-2.5 px-4">Role</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-6">Event Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {recentAudit.map((entry) => (
                <tr key={entry.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-6 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {formatDateTime(entry.timestamp)}
                  </td>
                  <td className="py-3 px-4 font-mono font-medium text-slate-900 whitespace-nowrap">
                    {entry.document_id}
                  </td>
                  <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                    {entry.role}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                    {entry.action}
                  </td>
                  <td className="py-3 px-6 text-slate-600 max-w-md">
                    {entry.details}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
