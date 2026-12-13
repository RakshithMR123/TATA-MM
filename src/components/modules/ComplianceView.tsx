import { useMemo, useState, type FormEvent } from 'react';
import { Download, FileDown, Lock, Search } from 'lucide-react';
import {
  CURRENCIES,
  PAYMENT_TERMS_OPTIONS,
  ROLES,
  type AuditLog,
  type Currency,
  type DashboardSummary,
  type Material,
  type UserRole,
  type Vendor,
} from '../../types/erp';
import { escapeCsvCell, formatDate, formatDateTime, formatINR } from '../../lib/api';
import { createVendor } from '../../lib/firestoreErp';
import { exportAuditReportPdf } from '../../lib/pdfExport';

interface ComplianceViewProps {
  userId: string;
  activeRole: UserRole;
  vendors: Vendor[];
  materials: Material[];
  auditLogs: AuditLog[];
  kpis: DashboardSummary['kpis'];
  fxRate: number;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

type ComplianceTab = 'vendors' | 'hsn' | 'audit';

export function ComplianceView({
  userId,
  activeRole,
  vendors,
  materials,
  auditLogs,
  kpis,
  fxRate,
  onRefresh,
  onNotify,
}: ComplianceViewProps) {
  const [activeTab, setActiveTab] = useState<ComplianceTab>('audit');

  // Vendor creation form state
  const [vName, setVName] = useState('');
  const [vCurrency, setVCurrency] = useState<Currency>('INR');
  const [vGstin, setVGstin] = useState('');
  const [vEmail, setVEmail] = useState('');
  const [vTerms, setVTerms] = useState<string>(PAYMENT_TERMS_OPTIONS[1]);
  const [vLocation, setVLocation] = useState('');
  const [creatingVendor, setCreatingVendor] = useState(false);

  // Audit filter state
  const [auditSearch, setAuditSearch] = useState('');
  const [auditRoleFilter, setAuditRoleFilter] = useState<string>('ALL');

  const canAddVendor = activeRole === 'System Admin';

  const handleCreateVendor = async (e: FormEvent) => {
    e.preventDefault();
    setCreatingVendor(true);
    try {
      const created = await createVendor(userId, activeRole, vendors, {
        name: vName,
        currency: vCurrency,
        gstin: vCurrency === 'USD' && !vGstin.trim() ? 'URP-EXPORT' : vGstin,
        email: vEmail,
        payment_terms: vTerms,
        location: vLocation,
      });
      onNotify(
        'success',
        `Vendor ${created.vendor_code} (${created.name}) added to Firestore Compliance Master.`
      );
      setVName('');
      setVGstin('');
      setVEmail('');
      setVLocation('');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to add vendor.');
    } finally {
      setCreatingVendor(false);
    }
  };

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (auditRoleFilter !== 'ALL' && log.role !== auditRoleFilter) return false;
      if (!q) return true;
      return (
        log.document_id.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        log.module.toLowerCase().includes(q) ||
        log.details.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditRoleFilter]);

  const handleExportAuditCsv = () => {
    const headers = ['ID', 'Timestamp', 'Role', 'Module', 'Action', 'Document ID', 'Details'];
    const rows = filteredAuditLogs.map((l) => [
      l.id,
      l.timestamp,
      l.role,
      l.module,
      l.action,
      l.document_id,
      l.details,
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map(escapeCsvCell).join(','))
      .join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tata-mm-audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('audit')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              activeTab === 'audit'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Immutable Audit Trail ({auditLogs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('vendors')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              activeTab === 'vendors'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Vendor Master &amp; GSTIN ({vendors.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('hsn')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              activeTab === 'hsn'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            HSN &amp; GST Tax Directory ({materials.length})
          </button>
        </div>
      </div>

      {/* Tab 1: Immutable Audit Trail */}
      {activeTab === 'audit' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Chronological System Audit Trail (Read-Only)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Append-only compliance ledger recording every document creation, approval, dispatch, and closure
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={auditRoleFilter}
                onChange={(e) => setAuditRoleFilter(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
              >
                <option value="ALL">All Roles</option>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Filter document ID, action..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md w-52 focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
              </div>

              <button
                type="button"
                onClick={handleExportAuditCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>

              <button
                type="button"
                onClick={() => {
                  exportAuditReportPdf(filteredAuditLogs, kpis, fxRate);
                  onNotify('success', `Downloaded Compliance Audit Report PDF (${filteredAuditLogs.length} entries).`);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <FileDown className="w-3.5 h-3.5" />
                Export PDF
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 px-6">Timestamp</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Module</th>
                  <th className="py-3 px-4">Document ID</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-6">Audit Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredAuditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTime(log.timestamp)}
                    </td>
                    <td className="py-3 px-4 text-slate-800 whitespace-nowrap font-medium">
                      {log.role}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {log.module}
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {log.document_id}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-3 px-6 text-slate-600 max-w-lg">
                      {log.details}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Tab 2: Vendor Master & GSTIN */}
      {activeTab === 'vendors' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-lg p-6">
            <div className="mb-4">
              <h2 className="text-base font-semibold text-slate-900">
                Register Compliance Vendor Master
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Validates 15-character Indian GSTIN for INR vendors or URP-EXPORT for international USD suppliers.
              </p>
            </div>

            {!canAddVendor ? (
              <div className="flex items-center gap-3 p-4 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600">
                <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                <span>
                  Vendor Master onboarding is restricted to <strong>System Admin</strong>.
                </span>
              </div>
            ) : (
              <form onSubmit={handleCreateVendor} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                  <div className="md:col-span-4">
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Vendor Legal Name
                    </label>
                    <input
                      type="text"
                      required
                      value={vName}
                      onChange={(e) => setVName(e.target.value)}
                      placeholder="e.g., Sahyadri Industrial Packaging Pvt. Ltd."
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Billing Currency
                    </label>
                    <select
                      value={vCurrency}
                      onChange={(e) => {
                        const next = e.target.value as Currency;
                        setVCurrency(next);
                        if (next === 'USD') setVGstin('URP-EXPORT');
                        else if (vGstin === 'URP-EXPORT') setVGstin('');
                      }}
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                    >
                      {CURRENCIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-3">
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      15-Char GSTIN / URP-EXPORT
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={15}
                      value={vGstin}
                      onChange={(e) => setVGstin(e.target.value.toUpperCase())}
                      placeholder={vCurrency === 'USD' ? 'URP-EXPORT' : '27AABCS1429B1Z5'}
                      className="w-full px-3 py-2 text-xs font-mono uppercase border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                    />
                  </div>

                  <div className="md:col-span-3">
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Payment Terms
                    </label>
                    <select
                      value={vTerms}
                      onChange={(e) => setVTerms(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                    >
                      {PAYMENT_TERMS_OPTIONS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                  <div className="md:col-span-5">
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Vendor Procurement Email
                    </label>
                    <input
                      type="email"
                      required
                      value={vEmail}
                      onChange={(e) => setVEmail(e.target.value)}
                      placeholder="dispatch@vendor.in"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                    />
                  </div>

                  <div className="md:col-span-5">
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      City / Country
                    </label>
                    <input
                      type="text"
                      required
                      value={vLocation}
                      onChange={(e) => setVLocation(e.target.value)}
                      placeholder="e.g., Chennai, Tamil Nadu"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <button
                      type="submit"
                      disabled={creatingVendor}
                      className="w-full px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md whitespace-nowrap"
                    >
                      {creatingVendor ? 'Saving...' : 'Add Vendor'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                Registered Vendor Master Directory ({vendors.length})
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-3 px-6">Vendor Code</th>
                    <th className="py-3 px-4">Vendor Legal Name</th>
                    <th className="py-3 px-4">GSTIN / Tax Class</th>
                    <th className="py-3 px-4">Currency</th>
                    <th className="py-3 px-4">Payment Terms</th>
                    <th className="py-3 px-4">Contact Email</th>
                    <th className="py-3 px-6 text-right">Location</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {vendors.map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-6 font-mono font-semibold text-slate-900">
                        {v.vendor_code}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">{v.name}</td>
                      <td className="py-3 px-4 font-mono text-slate-800">{v.gstin}</td>
                      <td className="py-3 px-4 font-mono text-slate-700">{v.currency}</td>
                      <td className="py-3 px-4 text-slate-700">{v.payment_terms}</td>
                      <td className="py-3 px-4 text-slate-600">{v.email}</td>
                      <td className="py-3 px-6 text-right text-slate-600">{v.location}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Tab 3: Material HSN / GST Directory */}
      {activeTab === 'hsn' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">
              Material HSN / SAC &amp; GST Tax Schedule ({materials.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Indian GST compliance mapping across Material Master items with CGST/SGST split and IGST schedule
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 px-6">HSN / SAC Code</th>
                  <th className="py-3 px-4">MM Code</th>
                  <th className="py-3 px-4">Material Description</th>
                  <th className="py-3 px-4 text-right">IGST Rate</th>
                  <th className="py-3 px-4 text-right">CGST + SGST</th>
                  <th className="py-3 px-4 text-right">Valuation (INR)</th>
                  <th className="py-3 px-6 text-right">Registered</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {materials.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6 font-mono font-semibold text-slate-900 tabular-nums">
                      {m.hsn_code}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700">{m.mm_code}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">
                      {m.name} · <span className="text-slate-500 font-normal">{m.category}</span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {m.gst_rate}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                      {m.gst_rate / 2}% + {m.gst_rate / 2}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatINR(m.standard_price_inr)} / {m.uom}
                    </td>
                    <td className="py-3 px-6 text-right font-mono tabular-nums text-slate-500">
                      {formatDate(m.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
