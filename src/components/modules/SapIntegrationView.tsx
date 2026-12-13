import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowDownToLine,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Link2,
  Play,
  RefreshCw,
  Search,
  Server,
} from 'lucide-react';
import type {
  AuditLog,
  Material,
  PulledSapMaterial,
  PurchaseOrder,
  PurchaseRequisition,
  SapDiagnosticProbeId,
  SapDiagnosticResult,
  SapStatusSummary,
  UserRole,
} from '../../types/erp';
import { formatCurrency, formatDate, formatDateTime } from '../../lib/api';
import {
  fetchSapStatus,
  pullSapMaterialsApi,
  runSapDiagnosticApi,
  syncGrnToSapApi,
  syncPoToSapApi,
  syncPrToSapApi,
  testSapGateway,
} from '../../lib/sapClient';
import {
  importSapMaterials,
  recordGrnSapSync,
  recordPoSapSync,
  recordPrSapSync,
  recordSapDiagnosticAudit,
} from '../../lib/firestoreErp';
import { exportSapAuditLogCsv, exportSapAuditLogPdf } from '../../lib/pdfExport';

interface SapIntegrationViewProps {
  userId: string;
  activeRole: UserRole;
  materials: Material[];
  requisitions: PurchaseRequisition[];
  purchaseOrders: PurchaseOrder[];
  auditLogs: AuditLog[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

type SyncTab = 'prs' | 'pos' | 'grns' | 'materials' | 'diagnostics' | 'audit';

const DIAGNOSTIC_PROBES: Array<{
  id: SapDiagnosticProbeId;
  method: 'GET' | 'POST';
  label: string;
  service: string;
  description: string;
}> = [
  {
    id: 'product_get',
    method: 'GET',
    label: 'Material Master Read (A_Product)',
    service: 'API_PRODUCT_SRV',
    description: 'Live OData read probe — succeeds (200) on both Public Sandbox and Dedicated Tenants.',
  },
  {
    id: 'pr_item_get',
    method: 'GET',
    label: 'PR Items Read (A_PurchaseRequisitionItem)',
    service: 'API_PURCHASEREQ_PROCESS_SRV',
    description: 'Verifies ME51N OData item read access and JSON response structure.',
  },
  {
    id: 'po_get',
    method: 'GET',
    label: 'Purchase Order Read (A_PurchaseOrder)',
    service: 'API_PURCHASEORDER_PROCESS_SRV',
    description: 'Verifies ME21N OData header read access and SAP PO schema.',
  },
  {
    id: 'metadata_get',
    method: 'GET',
    label: 'OData Service Metadata ($metadata)',
    service: 'API_PURCHASEREQ_PROCESS_SRV/$metadata',
    description: 'Inspects EDMX XML service definition and x-csrf-token capability.',
  },
  {
    id: 'pr_post_probe',
    method: 'POST',
    label: 'Purchase Requisition Write Probe (ME51N)',
    service: 'API_PURCHASEREQ_PROCESS_SRV/A_PurchaseRequisitionHeader',
    description: 'Tests live OData POST payload formatting — returns 405 on Public Sandbox vs. 201 on Dedicated Tenant.',
  },
];

const AUTH_LABELS: Record<SapStatusSummary['authType'], string> = {
  basic: 'Basic Auth (Communication User)',
  oauth2: 'OAuth 2.0 Client Credentials (SAP BTP / S/4HANA Cloud)',
  apikey: 'API Key (SAP Business Accelerator Hub)',
};

export function SapIntegrationView({
  userId,
  activeRole,
  materials,
  requisitions,
  purchaseOrders,
  auditLogs,
  onRefresh,
  onNotify,
}: SapIntegrationViewProps) {
  const [status, setStatus] = useState<SapStatusSummary | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    latencyMs?: number;
    csrfSupported?: boolean;
  } | null>(null);

  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [activeTab, setActiveTab] = useState<SyncTab>('prs');
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [previewPrId, setPreviewPrId] = useState<string | null>(null);

  const [pullingMaterials, setPullingMaterials] = useState(false);
  const [pulledMaterials, setPulledMaterials] = useState<PulledSapMaterial[]>([]);
  const [importingMaterials, setImportingMaterials] = useState(false);

  const [selectedProbe, setSelectedProbe] = useState<SapDiagnosticProbeId>('product_get');
  const [samplePrId, setSamplePrId] = useState<string>('');
  const [runningDiagnostic, setRunningDiagnostic] = useState(false);
  const [runningSuite, setRunningSuite] = useState(false);
  const [diagnosticHistory, setDiagnosticHistory] = useState<SapDiagnosticResult[]>([]);
  const [selectedDiagnosticIdx, setSelectedDiagnosticIdx] = useState<number>(0);
  const [copiedBlock, setCopiedBlock] = useState<'payload' | 'response' | null>(null);

  const [auditSearch, setAuditSearch] = useState('');
  const [auditFilter, setAuditFilter] = useState<'all' | 'sync' | 'diagnostics' | 'errors'>('all');

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const next = await fetchSapStatus();
      setStatus(next);
      if (!next.configured) {
        setShowSetupGuide(true);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to check SAP status.');
    } finally {
      setLoadingStatus(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const prById = useMemo(() => {
    const map = new Map<string, PurchaseRequisition>();
    for (const pr of requisitions) {
      map.set(pr.id, pr);
      map.set(pr.pr_number, pr);
    }
    return map;
  }, [requisitions]);

  const grnOrders = useMemo(
    () => purchaseOrders.filter((po) => po.status === 'Closed' && Boolean(po.grn_number)),
    [purchaseOrders]
  );

  const syncedPrCount = useMemo(
    () => requisitions.filter((pr) => Boolean(pr.sap_pr_number)).length,
    [requisitions]
  );

  const syncedPoCount = useMemo(
    () => purchaseOrders.filter((po) => Boolean(po.sap_po_number)).length,
    [purchaseOrders]
  );

  const syncedGrnCount = useMemo(
    () => purchaseOrders.filter((po) => Boolean(po.sap_grn_number)).length,
    [purchaseOrders]
  );

  const sapAuditLogs = useMemo(
    () =>
      auditLogs.filter(
        (log) => log.module === 'SAP Integration' || log.action.startsWith('SAP_')
      ),
    [auditLogs]
  );

  const filteredSapAuditLogs = useMemo(() => {
    const query = auditSearch.trim().toLowerCase();
    return sapAuditLogs.filter((log) => {
      if (auditFilter === 'diagnostics' && !log.action.includes('DIAGNOSTIC')) {
        return false;
      }
      if (
        auditFilter === 'sync' &&
        (log.action.includes('DIAGNOSTIC') || log.action.includes('FAILED') || log.action.includes('ERR'))
      ) {
        return false;
      }
      if (
        auditFilter === 'errors' &&
        !log.action.includes('FAILED') &&
        !log.action.includes('ERR')
      ) {
        return false;
      }
      if (!query) return true;
      return (
        log.document_id.toLowerCase().includes(query) ||
        log.action.toLowerCase().includes(query) ||
        log.details.toLowerCase().includes(query) ||
        log.role.toLowerCase().includes(query)
      );
    });
  }, [sapAuditLogs, auditSearch, auditFilter]);

  const activeDiagnostic = diagnosticHistory[selectedDiagnosticIdx] ?? null;

  const selectedSamplePr = useMemo(() => {
    if (samplePrId) {
      return requisitions.find((pr) => pr.id === samplePrId) ?? requisitions[0] ?? null;
    }
    return requisitions[0] ?? null;
  }, [requisitions, samplePrId]);

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testSapGateway();
      setTestResult({
        ok: true,
        message: res.message,
        latencyMs: res.latencyMs,
        csrfSupported: res.csrfSupported,
      });
      onNotify('success', res.message);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'SAP connection test failed.';
      setTestResult({ ok: false, message });
      onNotify('error', message);
    } finally {
      setTesting(false);
    }
  };

  const handleSyncPr = async (pr: PurchaseRequisition) => {
    setSyncingId(pr.id);
    try {
      const res = await syncPrToSapApi(pr);
      await recordPrSapSync(userId, activeRole, pr, {
        ok: true,
        sapDocumentNumber: res.sapDocumentNumber,
        syncedAt: res.syncedAt,
      });
      onNotify(
        'success',
        `${pr.pr_number} pushed to SAP S/4HANA as SAP PR ${res.sapDocumentNumber}.`
      );
      await onRefresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'SAP PR sync failed.';
      await recordPrSapSync(userId, activeRole, pr, { ok: false, error: message }).catch(() => {});
      onNotify('error', message);
      await onRefresh();
    } finally {
      setSyncingId(null);
    }
  };

  const handleSyncPo = async (po: PurchaseOrder) => {
    setSyncingId(po.id);
    const linkedPr = prById.get(po.pr_id) || prById.get(po.pr_number) || null;
    try {
      const res = await syncPoToSapApi(po, linkedPr);
      await recordPoSapSync(userId, activeRole, po, {
        ok: true,
        sapDocumentNumber: res.sapDocumentNumber,
        syncedAt: res.syncedAt,
      });
      onNotify(
        'success',
        `${po.po_number} pushed to SAP S/4HANA as SAP PO ${res.sapDocumentNumber}.`
      );
      await onRefresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'SAP PO sync failed.';
      await recordPoSapSync(userId, activeRole, po, { ok: false, error: message }).catch(() => {});
      onNotify('error', message);
      await onRefresh();
    } finally {
      setSyncingId(null);
    }
  };

  const handleSyncGrn = async (po: PurchaseOrder) => {
    if (!po.sap_po_number) {
      onNotify('error', `Sync ${po.po_number} to SAP first so SAP has a Purchase Order number for Movement 101.`);
      return;
    }
    setSyncingId(`grn-${po.id}`);
    const linkedPr = prById.get(po.pr_id) || prById.get(po.pr_number) || null;
    try {
      const res = await syncGrnToSapApi(po, linkedPr);
      await recordGrnSapSync(userId, activeRole, po, {
        ok: true,
        sapDocumentNumber: res.sapDocumentNumber,
        syncedAt: res.syncedAt,
      });
      onNotify(
        'success',
        `Posted ${po.grn_number || po.po_number} to SAP as Material Document ${res.sapDocumentNumber}.`
      );
      await onRefresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'SAP GRN posting failed.';
      await recordGrnSapSync(userId, activeRole, po, { ok: false, error: message }).catch(() => {});
      onNotify('error', message);
      await onRefresh();
    } finally {
      setSyncingId(null);
    }
  };

  const handlePullMaterials = async () => {
    setPullingMaterials(true);
    try {
      const res = await pullSapMaterialsApi(25);
      setPulledMaterials(res.materials);
      onNotify('success', `Fetched ${res.materials.length} material master records from SAP.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to pull SAP materials.');
    } finally {
      setPullingMaterials(false);
    }
  };

  const handleImportMaterials = async () => {
    if (pulledMaterials.length === 0) return;
    setImportingMaterials(true);
    try {
      const result = await importSapMaterials(userId, activeRole, materials, pulledMaterials);
      onNotify(
        'success',
        `Imported ${result.importedCount} SAP materials into Material Master (${result.skippedCount} already existed).`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to import SAP materials.');
    } finally {
      setImportingMaterials(false);
    }
  };

  const handleRunDiagnostic = async (probeId: SapDiagnosticProbeId = selectedProbe) => {
    setRunningDiagnostic(true);
    try {
      const res = await runSapDiagnosticApi(
        probeId,
        probeId === 'pr_post_probe' ? selectedSamplePr : null
      );
      setDiagnosticHistory((prev) => [res, ...prev].slice(0, 12));
      setSelectedDiagnosticIdx(0);
      await recordSapDiagnosticAudit(userId, activeRole, res).catch(() => {});
      onNotify(
        res.ok ? 'success' : 'error',
        `${res.method} ${res.label} returned HTTP ${res.httpStatus} (${res.latencyMs} ms).`
      );
      await onRefresh();
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'SAP OData diagnostic probe failed.'
      );
    } finally {
      setRunningDiagnostic(false);
    }
  };

  const handleRunComparisonSuite = async () => {
    setRunningSuite(true);
    try {
      const readRes = await runSapDiagnosticApi('product_get', null);
      await recordSapDiagnosticAudit(userId, activeRole, readRes).catch(() => {});

      const writeRes = await runSapDiagnosticApi('pr_post_probe', selectedSamplePr);
      await recordSapDiagnosticAudit(userId, activeRole, writeRes).catch(() => {});

      setDiagnosticHistory((prev) => [writeRes, readRes, ...prev].slice(0, 12));
      setSelectedDiagnosticIdx(0);
      onNotify(
        'success',
        `Comparison complete: GET read returned HTTP ${readRes.httpStatus}, POST write returned HTTP ${writeRes.httpStatus}.`
      );
      await onRefresh();
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'SAP Read vs. Write comparison failed.'
      );
    } finally {
      setRunningSuite(false);
    }
  };

  const handleCopyText = async (block: 'payload' | 'response', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBlock(block);
      setTimeout(() => setCopiedBlock((curr) => (curr === block ? null : curr)), 1800);
    } catch {
      onNotify('error', 'Unable to copy to clipboard.');
    }
  };

  const handleExportAuditCsv = (logsToExport: AuditLog[]) => {
    exportSapAuditLogCsv(logsToExport);
    onNotify('success', `Exported ${logsToExport.length} SAP audit log entries to CSV.`);
  };

  const handleExportAuditPdf = (logsToExport: AuditLog[]) => {
    exportSapAuditLogPdf(logsToExport, status);
    onNotify('success', `Exported ${logsToExport.length} SAP audit log entries to PDF.`);
  };

  return (
    <div className="space-y-6">
      {/* SAP Connection Summary Card */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <Link2 className="w-4 h-4 text-[#0070F2]" />
              <h2 className="text-base font-semibold text-slate-900">
                SAP S/4HANA &amp; ECC OData Connector
              </h2>
            </div>
            <p className="text-xs text-slate-500">
              Live server-side OData v2/v4 bridge for Purchase Requisitions (ME51N), Purchase Orders (ME21N), Goods Receipts (MIGO 101), and Material Master (MM03).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExportAuditCsv(sapAuditLogs)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export SAP Audit
            </button>
            <button
              type="button"
              onClick={() => void loadStatus()}
              disabled={loadingStatus}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleTestConnection()}
              disabled={testing || loadingStatus}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
            >
              <Server className="w-3.5 h-3.5" />
              {testing ? 'Testing SAP Gateway...' : 'Test SAP Connection'}
            </button>
          </div>
        </div>

        {/* Status Metrics Row */}
        <div className="mt-5 pt-5 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <div className="text-slate-500">Gateway Status</div>
            <div className="mt-1 font-medium flex items-center gap-1.5">
              {loadingStatus ? (
                <span className="text-slate-500">Checking server config...</span>
              ) : status?.configured ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  <span className="text-emerald-700">Configured on Server</span>
                </>
              ) : (
                <>
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  <span className="text-amber-700">Awaiting SAP Secrets</span>
                </>
              )}
            </div>
          </div>

          <div>
            <div className="text-slate-500">SAP Host &amp; Client</div>
            <div className="mt-1 font-mono text-slate-900 truncate">
              {status?.host ? `${status.host}${status.client ? ` (Client ${status.client})` : ''}` : 'Not configured'}
            </div>
          </div>

          <div>
            <div className="text-slate-500">Authentication Method</div>
            <div className="mt-1 text-slate-900">
              {status ? AUTH_LABELS[status.authType] : '—'}
            </div>
          </div>

          <div>
            <div className="text-slate-500">Synced Documents</div>
            <div className="mt-1 font-mono tabular-nums text-slate-900">
              {syncedPrCount} PR · {syncedPoCount} PO · {syncedGrnCount} GRN
            </div>
          </div>
        </div>

        {status?.configured && status.host?.toLowerCase().includes('sandbox.api.sap.com') && (
          <div className="mt-4 px-4 py-3 rounded-md border border-sky-200 bg-sky-50 text-xs text-sky-900">
            Connected to SAP&apos;s public sandbox (<span className="font-mono">sandbox.api.sap.com</span>), which is{' '}
            <strong>read-only</strong>: live reads (<strong>Test SAP Connection</strong> and{' '}
            <strong>Materials ← SAP</strong>) work immediately, while <strong>POST</strong> writes (PR, PO, and GRN
            creation) return HTTP 405 until connected to your company&apos;s SAP S/4HANA or ECC system.
          </div>
        )}

        {/* Live Test Connection Result */}
        {testResult && (
          <div
            className={`mt-4 px-4 py-3 rounded-md border text-xs flex items-start gap-2.5 ${
              testResult.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            {testResult.ok ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5">
              <div className="font-medium">{testResult.message}</div>
              {testResult.ok && (
                <div className="text-emerald-700 font-mono tabular-nums">
                  CSRF Token Handshake: {testResult.csrfSupported ? 'Verified' : 'Not required by endpoint'}
                  {testResult.latencyMs !== undefined ? ` · Round-trip ${testResult.latencyMs} ms` : ''}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Secrets Setup Guide Accordion */}
        <div className="mt-5 pt-4 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setShowSetupGuide((prev) => !prev)}
            className="flex items-center justify-between w-full text-left text-xs font-medium text-slate-700 hover:text-slate-900"
          >
            <span>
              How to Connect Your SAP System (Configure Server Secrets in Settings → Secrets)
            </span>
            {showSetupGuide ? (
              <ChevronUp className="w-4 h-4 text-slate-500" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500" />
            )}
          </button>

          {showSetupGuide && (
            <div className="mt-4 space-y-4 text-xs text-slate-600">
              {status?.configError && (
                <div className="px-3.5 py-2.5 rounded-md bg-rose-50 border border-rose-200 text-rose-800">
                  Configuration check: {status.configError}
                </div>
              )}

              <p>
                SAP credentials are kept strictly on the backend server and never exposed to the browser. Add these secrets in{' '}
                <strong className="text-slate-900">AI Studio → Settings → Secrets</strong>, then click{' '}
                <strong className="text-slate-900">Test SAP Connection</strong>:
              </p>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="p-4 rounded-md border border-slate-200 bg-slate-50/70 space-y-2">
                  <div className="font-semibold text-slate-900">
                    Option 1 · SAP S/4HANA or ECC (Basic Auth)
                  </div>
                  <div className="font-mono text-[11px] text-slate-700 space-y-1">
                    <div>SAP_BASE_URL=https://your-sap-host</div>
                    <div>SAP_CLIENT=100</div>
                    <div>SAP_AUTH_TYPE=basic</div>
                    <div>SAP_USERNAME=your_comm_user</div>
                    <div>SAP_PASSWORD=your_comm_password</div>
                  </div>
                </div>

                <div className="p-4 rounded-md border border-slate-200 bg-slate-50/70 space-y-2">
                  <div className="font-semibold text-slate-900">
                    Option 2 · SAP S/4HANA Cloud / BTP (OAuth 2.0)
                  </div>
                  <div className="font-mono text-[11px] text-slate-700 space-y-1">
                    <div>SAP_BASE_URL=https://my-api.s4hana.ondemand.com</div>
                    <div>SAP_AUTH_TYPE=oauth2</div>
                    <div>SAP_OAUTH_TOKEN_URL=https://.../oauth/token</div>
                    <div>SAP_OAUTH_CLIENT_ID=your_client_id</div>
                    <div>SAP_OAUTH_CLIENT_SECRET=your_client_secret</div>
                  </div>
                </div>

                <div className="p-4 rounded-md border border-slate-200 bg-slate-50/70 space-y-2">
                  <div className="font-semibold text-slate-900">
                    Option 3 · SAP Business Accelerator Hub Sandbox
                  </div>
                  <div className="font-mono text-[11px] text-slate-700 space-y-1">
                    <div>SAP_BASE_URL=https://sandbox.api.sap.com/s4hanacloud</div>
                    <div>SAP_AUTH_TYPE=apikey</div>
                    <div>SAP_API_KEY=your_sap_api_hub_key</div>
                  </div>
                </div>
              </div>

              <div className="text-[11px] text-slate-500 font-mono">
                Active OData Endpoints:{' '}
                {status?.services.purchaseRequisition} · {status?.services.purchaseOrder} ·{' '}
                {status?.services.materialDocument} · {status?.services.materialMaster}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Sync & Diagnostics Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-200/70 rounded-lg w-fit">
        {[
          { key: 'prs' as const, label: `PRs → SAP (${requisitions.length})` },
          { key: 'pos' as const, label: `POs → SAP (${purchaseOrders.length})` },
          { key: 'grns' as const, label: `GRNs → SAP (${grnOrders.length})` },
          { key: 'materials' as const, label: `Materials ← SAP` },
          { key: 'diagnostics' as const, label: `OData Diagnostics` },
          { key: 'audit' as const, label: `SAP Audit Log (${sapAuditLogs.length})` },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              activeTab === tab.key
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Purchase Requisitions -> SAP */}
      {activeTab === 'prs' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Purchase Requisitions → SAP (API_PURCHASEREQ_PROCESS_SRV)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Maps Plant Code, Storage Location, Delivery Date, Material Code, Quantity, and Price directly to SAP ME51N OData.
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {requisitions.map((pr) => {
              const isExpanded = previewPrId === pr.id;
              const odataPreview = {
                PurchaseRequisitionType: 'NB',
                PurReqnDescription: `${pr.pr_number} — ${pr.department}`.slice(0, 40),
                to_PurchaseReqnItem: {
                  results: [
                    {
                      PurchaseRequisitionItem: '10',
                      PurchaseRequisitionItemText: pr.material_name.slice(0, 40),
                      Material: pr.mm_code.slice(0, 18),
                      Plant: (pr.plant_code || 'PLT1').slice(0, 4),
                      StorageLocation: (pr.storage_location || '0001').slice(0, 4),
                      RequestedQuantity: String(pr.quantity),
                      BaseUnit: pr.material_uom,
                      PurchaseRequisitionPrice: String(pr.unit_price),
                      PurReqnItemCurrency: pr.currency,
                      DeliveryDate: `${pr.delivery_date || new Date().toISOString().slice(0, 10)}T00:00:00`,
                    },
                  ],
                },
              };

              return (
                <div key={pr.id} className="px-6 py-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5 text-xs">
                        <span className="font-mono text-sm font-semibold text-slate-900">
                          {pr.pr_number}
                        </span>
                        <span className="text-slate-500">· {pr.status}</span>
                        {pr.sap_pr_number ? (
                          <span className="font-mono text-emerald-700 font-medium">
                            · SAP PR {pr.sap_pr_number}
                          </span>
                        ) : (
                          <span className="text-slate-400">· Not synced to SAP</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-700 font-medium truncate">
                        {pr.mm_code} — {pr.material_name}
                      </div>
                      <div className="text-xs font-mono text-slate-500 tabular-nums">
                        Plant {pr.plant_code || '—'} · Storage {pr.storage_location || '—'} · Delivery{' '}
                        {pr.delivery_date ? formatDate(pr.delivery_date) : '—'} ·{' '}
                        {formatCurrency(pr.grand_total, pr.currency)}
                      </div>
                      {pr.sap_error && (
                        <div className="text-xs text-rose-600">{pr.sap_error}</div>
                      )}
                      {pr.sap_synced_at && (
                        <div className="text-[11px] text-slate-400 font-mono">
                          Last synced {formatDateTime(pr.sap_synced_at)}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewPrId(isExpanded ? null : pr.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                      >
                        <Code2 className="w-3.5 h-3.5" />
                        OData JSON
                      </button>
                      <button
                        type="button"
                        disabled={syncingId === pr.id}
                        onClick={() => void handleSyncPr(pr)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                        {syncingId === pr.id
                          ? 'Pushing...'
                          : pr.sap_pr_number
                            ? 'Re-Sync to SAP'
                            : 'Push to SAP'}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <pre className="p-3.5 bg-slate-900 text-slate-100 rounded-md text-[11px] font-mono overflow-x-auto">
                      {JSON.stringify(odataPreview, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Tab 2: Purchase Orders -> SAP */}
      {activeTab === 'pos' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">
              Purchase Orders → SAP (API_PURCHASEORDER_PROCESS_SRV)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Creates standard NB Purchase Orders in SAP linked to your Vendor Code and synced SAP PR number.
            </p>
          </div>

          <div className="divide-y divide-slate-100">
            {purchaseOrders.map((po) => (
              <div
                key={po.id}
                className="px-6 py-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5 text-xs">
                    <span className="font-mono text-sm font-semibold text-slate-900">
                      {po.po_number}
                    </span>
                    <span className="text-slate-500">· {po.status}</span>
                    {po.sap_po_number ? (
                      <span className="font-mono text-emerald-700 font-medium">
                        · SAP PO {po.sap_po_number}
                      </span>
                    ) : (
                      <span className="text-slate-400">· Not synced to SAP</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-700 font-medium">
                    {po.vendor_code} ({po.vendor_name}) · {po.mm_code} — {po.material_name}
                  </div>
                  <div className="text-xs font-mono text-slate-500 tabular-nums">
                    Ref {po.pr_number} · Qty {po.quantity} {po.material_uom} ·{' '}
                    {formatCurrency(po.grand_total, po.currency)} · Delivery{' '}
                    {formatDate(po.expected_delivery_date)}
                  </div>
                  {po.sap_error && (
                    <div className="text-xs text-rose-600">{po.sap_error}</div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={syncingId === po.id}
                  onClick={() => void handleSyncPo(po)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  {syncingId === po.id
                    ? 'Pushing...'
                    : po.sap_po_number
                      ? 'Re-Sync PO'
                      : 'Push PO to SAP'}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Tab 3: Goods Receipts (GRN) -> SAP */}
      {activeTab === 'grns' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">
              Goods Receipts (GRN) → SAP (API_MATERIAL_DOCUMENT_SRV · Movement 101)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Posts verified warehouse GRNs against the corresponding SAP Purchase Order to update live SAP inventory.
            </p>
          </div>

          {grnOrders.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-slate-500">
              No closed Goods Receipt Notes available to post yet. Complete a GRN in the GRN &amp; PO Closure module first.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {grnOrders.map((po) => (
                <div
                  key={po.id}
                  className="px-6 py-4 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      <span className="font-mono text-sm font-semibold text-slate-900">
                        {po.grn_number}
                      </span>
                      <span className="font-mono text-slate-500">· {po.po_number}</span>
                      {po.sap_grn_number ? (
                        <span className="font-mono text-emerald-700 font-medium">
                          · SAP Mat. Doc {po.sap_grn_number}
                        </span>
                      ) : (
                        <span className="text-slate-400">· Pending SAP Posting</span>
                      )}
                    </div>
                    <div className="text-xs font-mono text-slate-600 tabular-nums">
                      {po.mm_code} · Received {po.received_quantity ?? po.quantity}{' '}
                      {po.material_uom} · SAP PO: {po.sap_po_number || 'Sync PO first'}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={syncingId === `grn-${po.id}` || !po.sap_po_number}
                    onClick={() => void handleSyncGrn(po)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    {syncingId === `grn-${po.id}` ? 'Posting...' : 'Post GRN (101)'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab 4: Pull Material Master <- SAP */}
      {activeTab === 'materials' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Pull Material Master ← SAP (API_PRODUCT_SRV)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Fetch live SAP Material Master records (A_Product) and import new codes directly into TATA MM.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pullingMaterials}
                onClick={() => void handlePullMaterials()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                {pullingMaterials ? 'Fetching from SAP...' : 'Pull Materials from SAP'}
              </button>
              {pulledMaterials.length > 0 && (
                <button
                  type="button"
                  disabled={importingMaterials}
                  onClick={() => void handleImportMaterials()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                >
                  <Database className="w-3.5 h-3.5" />
                  {importingMaterials
                    ? 'Importing...'
                    : `Import ${pulledMaterials.length} to Material Master`}
                </button>
              )}
            </div>
          </div>

          {pulledMaterials.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-slate-500">
              Click <strong className="text-slate-700">Pull Materials from SAP</strong> to query live A_Product records from your connected SAP Gateway.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-6 py-3 font-medium">SAP Material Code</th>
                    <th className="px-6 py-3 font-medium">Description</th>
                    <th className="px-6 py-3 font-medium">Type</th>
                    <th className="px-6 py-3 font-medium">Base UoM</th>
                    <th className="px-6 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pulledMaterials.map((item) => {
                    const exists = materials.some(
                      (m) => m.mm_code.toUpperCase() === item.mm_code.toUpperCase()
                    );
                    return (
                      <tr key={item.mm_code}>
                        <td className="px-6 py-3 font-mono font-medium text-slate-900">
                          {item.mm_code}
                        </td>
                        <td className="px-6 py-3 text-slate-700">{item.name}</td>
                        <td className="px-6 py-3 font-mono text-slate-600">{item.product_type}</td>
                        <td className="px-6 py-3 font-mono text-slate-600">{item.uom}</td>
                        <td className="px-6 py-3">
                          {exists ? (
                            <span className="text-slate-500">Already in Material Master</span>
                          ) : (
                            <span className="text-emerald-700 font-medium">Ready to import</span>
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
      )}

      {/* Tab 5: OData Diagnostics Panel */}
      {activeTab === 'diagnostics' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#0070F2]" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    SAP OData Real-Time Diagnostic Console
                  </h3>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Execute live read and write probes against your configured SAP Gateway to inspect redacted HTTP headers, OData payload formatting, and Sandbox vs. Dedicated Tenant status codes.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={runningDiagnostic || runningSuite}
                  onClick={() => void handleRunComparisonSuite()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                >
                  <Activity className="w-3.5 h-3.5" />
                  {runningSuite ? 'Comparing...' : 'Run Read + Write Comparison'}
                </button>
                <button
                  type="button"
                  disabled={runningDiagnostic || runningSuite}
                  onClick={() => void handleRunDiagnostic(selectedProbe)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  {runningDiagnostic ? 'Running Probe...' : 'Run Selected Probe'}
                </button>
              </div>
            </div>

            <div className="p-6 space-y-5">
              {/* Probe Selection Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {DIAGNOSTIC_PROBES.map((probe) => {
                  const isSelected = selectedProbe === probe.id;
                  return (
                    <button
                      key={probe.id}
                      type="button"
                      onClick={() => setSelectedProbe(probe.id)}
                      className={`text-left p-3.5 rounded-md border transition-colors space-y-1.5 ${
                        isSelected
                          ? 'border-[#0070F2] bg-sky-50/40'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-mono text-[11px] font-semibold ${
                            probe.method === 'POST' ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {probe.method}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400 truncate">
                          {probe.service}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-slate-900">{probe.label}</div>
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        {probe.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Sample PR selector for POST payload formatting */}
              {(selectedProbe === 'pr_post_probe' || requisitions.length > 0) && (
                <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <label
                      htmlFor="sap-diagnostic-pr-select"
                      className="text-xs font-medium text-slate-800 block"
                    >
                      Sample Purchase Requisition for POST OData Payload Formatting
                    </label>
                    <p className="text-[11px] text-slate-500">
                      Used by the <span className="font-mono">pr_post_probe</span> and Read + Write Comparison suite to build a live ME51N JSON body.
                    </p>
                  </div>
                  <select
                    id="sap-diagnostic-pr-select"
                    value={selectedSamplePr?.id || ''}
                    onChange={(e) => setSamplePrId(e.target.value)}
                    className="min-w-[260px] max-w-full px-3 py-2 text-xs font-mono text-slate-800 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0070F2]"
                  >
                    {requisitions.length === 0 ? (
                      <option value="">Default synthetic PR payload</option>
                    ) : (
                      requisitions.map((pr) => (
                        <option key={pr.id} value={pr.id}>
                          {pr.pr_number} · {pr.mm_code} · Plant {pr.plant_code || 'PLT1'}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}
            </div>
          </section>

          {/* Session Probe History Bar (click to switch between Read & Write results) */}
          {diagnosticHistory.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-3 border-b border-slate-100 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">
                  Recent Diagnostic Runs ({diagnosticHistory.length})
                </span>
                <span className="text-[11px] text-slate-500">
                  Every run is automatically recorded in the SAP Audit Log
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-6 py-2.5 font-medium">Method &amp; Probe</th>
                      <th className="px-4 py-2.5 font-medium">Actual HTTP</th>
                      <th className="px-4 py-2.5 font-medium">Sandbox Expected</th>
                      <th className="px-4 py-2.5 font-medium">Dedicated Tenant Expected</th>
                      <th className="px-4 py-2.5 font-medium">Latency</th>
                      <th className="px-6 py-2.5 font-medium">Tested At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {diagnosticHistory.map((item, idx) => {
                      const active = idx === selectedDiagnosticIdx;
                      return (
                        <tr
                          key={`${item.testedAt}-${item.probeId}-${idx}`}
                          onClick={() => setSelectedDiagnosticIdx(idx)}
                          className={`cursor-pointer transition-colors ${
                            active ? 'bg-sky-50/60' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="px-6 py-2.5">
                            <span
                              className={`font-mono font-semibold mr-2 ${
                                item.method === 'POST' ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              {item.method}
                            </span>
                            <span className="text-slate-900 font-medium">{item.label}</span>
                          </td>
                          <td className="px-4 py-2.5 font-mono font-semibold tabular-nums">
                            <span
                              className={
                                item.ok
                                  ? 'text-emerald-700'
                                  : item.httpStatus === 405
                                    ? 'text-amber-700'
                                    : 'text-rose-700'
                              }
                            >
                              {item.httpStatus || 'ERR'} {item.statusText}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600">
                            {item.expectedSandboxCode}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600">
                            {item.expectedTenantCode}
                          </td>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                            {item.latencyMs} ms
                          </td>
                          <td className="px-6 py-2.5 font-mono text-[11px] text-slate-500">
                            {formatDateTime(item.testedAt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Detailed Inspector for Active Probe Result */}
          {activeDiagnostic ? (
            <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
              {/* Top Diagnostic Summary */}
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`font-mono font-semibold ${
                        activeDiagnostic.method === 'POST' ? 'text-amber-700' : 'text-emerald-700'
                      }`}
                    >
                      {activeDiagnostic.method}
                    </span>
                    <span className="font-semibold text-slate-900 text-sm">
                      {activeDiagnostic.label}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono text-slate-600">
                      {activeDiagnostic.environmentType}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 break-all">
                    {activeDiagnostic.targetUrl}
                  </div>
                </div>

                <div className="flex items-center gap-4 text-xs font-mono tabular-nums shrink-0">
                  <div className="text-right">
                    <div className="text-[11px] font-sans text-slate-500">HTTP Status</div>
                    <div
                      className={`font-semibold text-sm ${
                        activeDiagnostic.ok
                          ? 'text-emerald-700'
                          : activeDiagnostic.httpStatus === 405
                            ? 'text-amber-700'
                            : 'text-rose-700'
                      }`}
                    >
                      {activeDiagnostic.httpStatus || 'NET_ERR'} {activeDiagnostic.statusText}
                    </div>
                  </div>
                  <div className="h-7 w-px bg-slate-200" />
                  <div className="text-right">
                    <div className="text-[11px] font-sans text-slate-500">Latency</div>
                    <div className="font-semibold text-sm text-slate-900">
                      {activeDiagnostic.latencyMs} ms
                    </div>
                  </div>
                  <div className="h-7 w-px bg-slate-200" />
                  <div className="text-right">
                    <div className="text-[11px] font-sans text-slate-500">CSRF Token</div>
                    <div className="font-semibold text-sm text-slate-900">
                      {activeDiagnostic.csrfTokenReceived ? 'Issued' : 'None'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Sandbox vs Dedicated Tenant Response Code Comparison */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/70">
                  <div className="text-slate-500">Actual Response</div>
                  <div className="mt-1 font-mono font-semibold text-slate-900">
                    HTTP {activeDiagnostic.httpStatus || 'ERR'} · {activeDiagnostic.authType.toUpperCase()}
                  </div>
                </div>
                <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/70">
                  <div className="text-slate-500">SAP Public Sandbox Expected</div>
                  <div className="mt-1 font-mono font-medium text-slate-900">
                    {activeDiagnostic.expectedSandboxCode}
                  </div>
                </div>
                <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/70">
                  <div className="text-slate-500">Dedicated S/4HANA Tenant Expected</div>
                  <div className="mt-1 font-mono font-medium text-slate-900">
                    {activeDiagnostic.expectedTenantCode}
                  </div>
                </div>
              </div>

              {/* Live Diagnosis Banner */}
              <div
                className={`px-4 py-3 rounded-md border text-xs flex items-start gap-2.5 ${
                  activeDiagnostic.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : activeDiagnostic.httpStatus === 405
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                {activeDiagnostic.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      activeDiagnostic.httpStatus === 405 ? 'text-amber-600' : 'text-rose-600'
                    }`}
                  />
                )}
                <div>{activeDiagnostic.diagnosis}</div>
              </div>

              {/* Request & Response HTTP Headers */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="border border-slate-200 rounded-md overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800">
                      Request Headers (Credentials Redacted)
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {Object.keys(activeDiagnostic.requestHeaders).length} headers
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                    {Object.entries(activeDiagnostic.requestHeaders).map(([key, value]) => (
                      <div
                        key={key}
                        className="px-4 py-2 grid grid-cols-12 gap-2 text-[11px] font-mono"
                      >
                        <div className="col-span-5 text-slate-500 break-all">{key}</div>
                        <div className="col-span-7 text-slate-900 break-all">{value}</div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-md overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800">
                      SAP Response Headers
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {Object.keys(activeDiagnostic.responseHeaders).length} headers
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                    {Object.keys(activeDiagnostic.responseHeaders).length === 0 ? (
                      <div className="px-4 py-4 text-xs text-slate-400">
                        No HTTP response headers captured.
                      </div>
                    ) : (
                      Object.entries(activeDiagnostic.responseHeaders).map(([key, value]) => (
                        <div
                          key={key}
                          className="px-4 py-2 grid grid-cols-12 gap-2 text-[11px] font-mono"
                        >
                          <div className="col-span-5 text-slate-500 break-all">{key}</div>
                          <div className="col-span-7 text-slate-900 break-all">{value}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Formatted OData Request Payload (if POST) */}
              {activeDiagnostic.requestPayload && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800">
                      Formatted SAP OData Request Payload (JSON)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyText(
                          'payload',
                          JSON.stringify(activeDiagnostic.requestPayload, null, 2)
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                    >
                      {copiedBlock === 'payload' ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          Copy JSON
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-4 bg-slate-900 text-slate-100 rounded-md text-[11px] font-mono overflow-x-auto max-h-72">
                    {JSON.stringify(activeDiagnostic.requestPayload, null, 2)}
                  </pre>
                </div>
              )}

              {/* Live SAP Response Body Preview */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">
                    Live SAP Gateway Response Body Preview
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText('response', activeDiagnostic.responsePreview)
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                  >
                    {copiedBlock === 'response' ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy Response
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-4 bg-slate-900 text-slate-100 rounded-md text-[11px] font-mono overflow-x-auto max-h-80 whitespace-pre-wrap break-words">
                  {activeDiagnostic.responsePreview || '(Empty response body)'}
                </pre>
              </div>
            </section>
          ) : (
            <section className="bg-white border border-slate-200 rounded-lg px-6 py-10 text-center text-xs text-slate-500">
              Select a probe above and click{' '}
              <strong className="text-slate-700">Run Selected Probe</strong> or{' '}
              <strong className="text-slate-700">Run Read + Write Comparison</strong> to inspect live HTTP headers, OData payload formatting, and Sandbox vs. Dedicated Tenant response codes.
            </section>
          )}
        </div>
      )}

      {/* Tab 6: SAP Audit Log & Export */}
      {activeTab === 'audit' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                SAP Integration Audit Trail
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Immutable log of every SAP PR/PO/GRN sync, Material Master import, and OData diagnostic probe with CSV and PDF export.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleExportAuditCsv(filteredSapAuditLogs)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Export CSV ({filteredSapAuditLogs.length})
              </button>
              <button
                type="button"
                onClick={() => handleExportAuditPdf(filteredSapAuditLogs)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] rounded-md transition-colors whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                Export PDF Report
              </button>
            </div>
          </div>

          {/* Filter & Search Bar */}
          <div className="px-6 py-3 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search document ID, SAP action, or HTTP details..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#0070F2]"
              />
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              {(
                [
                  { key: 'all', label: 'All Events' },
                  { key: 'sync', label: 'Sync & Imports' },
                  { key: 'diagnostics', label: 'Diagnostics' },
                  { key: 'errors', label: 'Errors & 405s' },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setAuditFilter(item.key)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    auditFilter === item.key
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {filteredSapAuditLogs.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-slate-500">
              {sapAuditLogs.length === 0
                ? 'No SAP integration events recorded yet. Run an OData diagnostic probe, pull materials, or sync a document to generate SAP audit logs.'
                : 'No SAP audit entries match your current filter.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-6 py-3 font-medium">Timestamp</th>
                    <th className="px-4 py-3 font-medium">Role</th>
                    <th className="px-4 py-3 font-medium">Document / Probe</th>
                    <th className="px-4 py-3 font-medium">SAP Action</th>
                    <th className="px-6 py-3 font-medium">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSapAuditLogs.map((log) => {
                    const isErr =
                      log.action.includes('FAILED') || log.action.includes('ERR');
                    return (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="px-6 py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                          {formatDateTime(log.timestamp)}
                        </td>
                        <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                          {log.role}
                        </td>
                        <td className="px-4 py-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                          {log.document_id}
                        </td>
                        <td
                          className={`px-4 py-3 font-mono text-[11px] font-medium whitespace-nowrap ${
                            isErr ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {log.action}
                        </td>
                        <td className="px-6 py-3 text-slate-600 max-w-xl break-words">
                          {log.details}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
