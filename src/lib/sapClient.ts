import { auth } from '../firebase';
import type {
  PulledSapMaterial,
  PurchaseOrder,
  PurchaseRequisition,
  SapDiagnosticProbeId,
  SapDiagnosticResult,
  SapStatusSummary,
} from '../types/erp';

const API_BASE = String(import.meta.env.VITE_API_BASE_URL || '')
  .trim()
  .replace(/\/+$/, '');

function isStaticGithubPagesWithoutBackend(): boolean {
  if (API_BASE) return false;
  if (typeof window === 'undefined') return false;
  return window.location.hostname.endsWith('.github.io');
}

function resolveApiUrl(path: string): string {
  return API_BASE ? `${API_BASE}${path}` : path;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to access the SAP connector.');
  }
  const token = await user.getIdToken();
  return {
    'X-Firebase-Auth': token,
    'Content-Type': 'application/json',
  };
}

async function sapFetch<T>(
  path: string,
  options?: { method?: 'GET' | 'POST'; body?: unknown }
): Promise<T> {
  if (isStaticGithubPagesWithoutBackend()) {
    throw new Error(
      'GitHub Pages hosts static frontend files only. Set repository variable VITE_API_BASE_URL to a hosted TATA MM Node backend to use live SAP OData APIs from github.io.'
    );
  }

  const headers = await getAuthHeaders();
  const res = await fetch(resolveApiUrl(path), {
    method: options?.method ?? 'GET',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const rawText = await res.text();
  let payload: ({ error?: string } & Partial<T>) | null = null;
  try {
    payload = rawText ? (JSON.parse(rawText) as { error?: string } & Partial<T>) : null;
  } catch {
    payload = null;
  }

  if (!res.ok) {
    throw new Error(
      payload?.error || `SAP request failed (HTTP ${res.status}).`
    );
  }

  if (!payload || typeof payload !== 'object') {
    throw new Error(
      `SAP API returned an unexpected non-JSON response (HTTP ${res.status}). Please refresh the page and try again.`
    );
  }

  return payload as T;
}

export async function fetchSapStatus(): Promise<SapStatusSummary> {
  if (isStaticGithubPagesWithoutBackend()) {
    return {
      configured: false,
      host: null,
      client: null,
      authType: 'apikey',
      missingVars: ['VITE_API_BASE_URL'],
      configError:
        'Hosted on GitHub Pages (static site). Firebase Auth, Realtime Database, PDF/CSV exports, and all ERP modules run natively here; connect a Node API server via VITE_API_BASE_URL to enable server-side SAP OData calls.',
      services: {
        purchaseRequisition: '/sap/opu/odata/sap/API_PURCHASEREQ_PROCESS_SRV',
        purchaseOrder: '/sap/opu/odata/sap/API_PURCHASEORDER_PROCESS_SRV',
        materialMaster: '/sap/opu/odata/sap/API_PRODUCT_SRV',
        materialDocument: '/sap/opu/odata/sap/API_MATERIAL_DOCUMENT_SRV',
      },
    };
  }
  return sapFetch<SapStatusSummary>('/api/sap/status', { method: 'GET' });
}

export async function testSapGateway(): Promise<{
  connected: boolean;
  host: string;
  httpStatus: number;
  latencyMs: number;
  csrfSupported: boolean;
  message: string;
}> {
  return sapFetch('/api/sap/test', { method: 'POST', body: {} });
}

export interface SapSyncResult {
  sapDocumentNumber: string;
  servicePath: string;
  httpStatus: number;
  syncedAt: string;
}

function assertSapSyncResult(res: Partial<SapSyncResult>, docLabel: string): SapSyncResult {
  const sapDoc = typeof res.sapDocumentNumber === 'string' ? res.sapDocumentNumber.trim() : '';
  if (!sapDoc) {
    throw new Error(
      `SAP did not return a ${docLabel} number. Verify your SAP server connection and OData service configuration.`
    );
  }
  return {
    sapDocumentNumber: sapDoc,
    servicePath: typeof res.servicePath === 'string' ? res.servicePath : '',
    httpStatus: typeof res.httpStatus === 'number' ? res.httpStatus : 200,
    syncedAt: typeof res.syncedAt === 'string' && res.syncedAt ? res.syncedAt : new Date().toISOString(),
  };
}

export async function syncPrToSapApi(pr: PurchaseRequisition): Promise<SapSyncResult> {
  const res = await sapFetch<Partial<SapSyncResult>>('/api/sap/sync-pr', {
    method: 'POST',
    body: {
      pr_number: pr.pr_number,
      department: pr.department,
      mm_code: pr.mm_code,
      material_name: pr.material_name,
      material_uom: pr.material_uom,
      plant_code: pr.plant_code || 'PLT1',
      storage_location: pr.storage_location || '0001',
      delivery_date: pr.delivery_date || new Date().toISOString().slice(0, 10),
      quantity: pr.quantity,
      currency: pr.currency,
      unit_price: pr.unit_price,
      justification: pr.justification,
    },
  });
  return assertSapSyncResult(res, 'Purchase Requisition');
}

export async function syncPoToSapApi(
  po: PurchaseOrder,
  linkedPr?: PurchaseRequisition | null
): Promise<SapSyncResult> {
  const res = await sapFetch<Partial<SapSyncResult>>('/api/sap/sync-po', {
    method: 'POST',
    body: {
      po_number: po.po_number,
      pr_number: po.pr_number,
      sap_pr_number: linkedPr?.sap_pr_number ?? null,
      vendor_code: po.vendor_code,
      mm_code: po.mm_code,
      material_name: po.material_name,
      material_uom: po.material_uom,
      plant_code: linkedPr?.plant_code || 'PLT1',
      storage_location: po.delivery_location || linkedPr?.storage_location || '0001',
      quantity: po.quantity,
      currency: po.currency,
      unit_price: po.unit_price,
      expected_delivery_date: po.expected_delivery_date,
    },
  });
  return assertSapSyncResult(res, 'Purchase Order');
}

export async function syncGrnToSapApi(
  po: PurchaseOrder,
  linkedPr?: PurchaseRequisition | null
): Promise<SapSyncResult> {
  const res = await sapFetch<Partial<SapSyncResult>>('/api/sap/sync-grn', {
    method: 'POST',
    body: {
      po_number: po.po_number,
      sap_po_number: po.sap_po_number || '',
      grn_number: po.grn_number || '',
      mm_code: po.mm_code,
      material_uom: po.material_uom,
      plant_code: linkedPr?.plant_code || 'PLT1',
      storage_location: po.delivery_location || linkedPr?.storage_location || '0001',
      received_quantity: po.received_quantity ?? po.quantity,
      vendor_invoice_number: po.vendor_invoice_number || '',
    },
  });
  return assertSapSyncResult(res, 'Material Document');
}

export async function pullSapMaterialsApi(limit = 20): Promise<{
  materials: PulledSapMaterial[];
  servicePath: string;
  fetchedAt: string;
}> {
  const res = await sapFetch<{
    materials?: PulledSapMaterial[];
    servicePath?: string;
    fetchedAt?: string;
  }>('/api/sap/pull-materials', {
    method: 'POST',
    body: { limit },
  });
  return {
    materials: Array.isArray(res.materials) ? res.materials : [],
    servicePath: typeof res.servicePath === 'string' ? res.servicePath : '',
    fetchedAt: typeof res.fetchedAt === 'string' ? res.fetchedAt : new Date().toISOString(),
  };
}

export async function runSapDiagnosticApi(
  probeId: SapDiagnosticProbeId,
  samplePr?: PurchaseRequisition | null
): Promise<SapDiagnosticResult> {
  return sapFetch<SapDiagnosticResult>('/api/sap/diagnose', {
    method: 'POST',
    body: {
      probeId,
      samplePr: samplePr
        ? {
            pr_number: samplePr.pr_number,
            department: samplePr.department,
            mm_code: samplePr.mm_code,
            material_name: samplePr.material_name,
            material_uom: samplePr.material_uom,
            plant_code: samplePr.plant_code || 'PLT1',
            storage_location: samplePr.storage_location || '0001',
            delivery_date: samplePr.delivery_date || new Date().toISOString().slice(0, 10),
            quantity: samplePr.quantity,
            currency: samplePr.currency,
            unit_price: samplePr.unit_price,
            justification: samplePr.justification,
          }
        : undefined,
    },
  });
}
