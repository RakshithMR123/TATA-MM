import dotenv from 'dotenv';

export type SapAuthType = 'basic' | 'oauth2' | 'apikey';

export interface SapStatusSummary {
  configured: boolean;
  host: string | null;
  client: string | null;
  authType: SapAuthType;
  missingVars: string[];
  configError: string | null;
  services: {
    purchaseRequisition: string;
    purchaseOrder: string;
    materialMaster: string;
    materialDocument: string;
  };
}

interface ResolvedSapConfig {
  baseUrl: string;
  host: string;
  client: string | null;
  authType: SapAuthType;
  username: string;
  password: string;
  apiKey: string;
  oauthTokenUrl: string;
  oauthClientId: string;
  oauthClientSecret: string;
  oauthScope: string;
  services: {
    purchaseRequisition: string;
    purchaseOrder: string;
    materialMaster: string;
    materialDocument: string;
  };
}

interface OAuthTokenCache {
  token: string;
  expiresAt: number;
}

let oauthCache: OAuthTokenCache | null = null;

const DEFAULT_SERVICES = {
  purchaseRequisition: '/sap/opu/odata/sap/API_PURCHASEREQ_PROCESS_SRV',
  purchaseOrder: '/sap/opu/odata/sap/API_PURCHASEORDER_PROCESS_SRV',
  materialMaster: '/sap/opu/odata/sap/API_PRODUCT_SRV',
  materialDocument: '/sap/opu/odata/sap/API_MATERIAL_DOCUMENT_SRV',
};

function isBlockedPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // Block IPv4 loopback, link-local, and RFC1918 private ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }

  // Block IPv6 link-local / unique-local
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }

  return false;
}

function validateSafeHttpsUrl(rawUrl: string, label: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`${label} must be a valid HTTPS URL.`);
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`${label} must use https:// for secure SAP communication.`);
  }

  if (!parsed.hostname || isBlockedPrivateHost(parsed.hostname)) {
    throw new Error(
      `${label} cannot target localhost, private network IPs, or cloud metadata hosts.`
    );
  }

  return parsed;
}

function sanitizeServicePath(rawPath: string | undefined, fallback: string): string {
  const candidate = (rawPath || fallback).trim();
  if (
    !candidate.startsWith('/') ||
    candidate.startsWith('//') ||
    candidate.includes('..') ||
    candidate.includes('://')
  ) {
    return fallback;
  }
  return candidate.replace(/\/+$/, '');
}

function readSapConfig(): {
  config: ResolvedSapConfig | null;
  status: SapStatusSummary;
} {
  dotenv.config();
  const apiKey = (process.env.SAP_API_KEY || '').trim();
  const rawBaseUrl = (
    process.env.SAP_BASE_URL ||
    (apiKey ? 'https://sandbox.api.sap.com/s4hanacloud' : '')
  )
    .trim()
    .replace(/\/+$/, '');
  const client = (process.env.SAP_CLIENT || '').trim() || null;
  const rawAuthType = (
    process.env.SAP_AUTH_TYPE ||
    (apiKey ? 'apikey' : 'basic')
  )
    .trim()
    .toLowerCase();
  const authType: SapAuthType =
    rawAuthType === 'oauth2' || rawAuthType === 'apikey' ? rawAuthType : 'basic';

  const username = (process.env.SAP_USERNAME || '').trim();
  const password = (process.env.SAP_PASSWORD || '').trim();
  const oauthTokenUrl = (process.env.SAP_OAUTH_TOKEN_URL || '').trim();
  const oauthClientId = (process.env.SAP_OAUTH_CLIENT_ID || '').trim();
  const oauthClientSecret = (process.env.SAP_OAUTH_CLIENT_SECRET || '').trim();
  const oauthScope = (process.env.SAP_OAUTH_SCOPE || '').trim();

  const services = {
    purchaseRequisition: sanitizeServicePath(
      process.env.SAP_PR_SERVICE_PATH,
      DEFAULT_SERVICES.purchaseRequisition
    ),
    purchaseOrder: sanitizeServicePath(
      process.env.SAP_PO_SERVICE_PATH,
      DEFAULT_SERVICES.purchaseOrder
    ),
    materialMaster: sanitizeServicePath(
      process.env.SAP_MATERIAL_SERVICE_PATH,
      DEFAULT_SERVICES.materialMaster
    ),
    materialDocument: sanitizeServicePath(
      process.env.SAP_GRN_SERVICE_PATH,
      DEFAULT_SERVICES.materialDocument
    ),
  };

  const missingVars: string[] = [];
  if (!rawBaseUrl) missingVars.push('SAP_BASE_URL');

  if (authType === 'basic') {
    if (!username) missingVars.push('SAP_USERNAME');
    if (!password) missingVars.push('SAP_PASSWORD');
  } else if (authType === 'apikey') {
    if (!apiKey) missingVars.push('SAP_API_KEY');
  } else if (authType === 'oauth2') {
    if (!oauthTokenUrl) missingVars.push('SAP_OAUTH_TOKEN_URL');
    if (!oauthClientId) missingVars.push('SAP_OAUTH_CLIENT_ID');
    if (!oauthClientSecret) missingVars.push('SAP_OAUTH_CLIENT_SECRET');
  }

  let parsedBase: URL | null = null;
  let configError: string | null = null;

  if (rawBaseUrl) {
    try {
      parsedBase = validateSafeHttpsUrl(rawBaseUrl, 'SAP_BASE_URL');
    } catch (err) {
      configError = err instanceof Error ? err.message : 'Invalid SAP_BASE_URL.';
    }
  }

  if (authType === 'oauth2' && oauthTokenUrl && !configError) {
    try {
      validateSafeHttpsUrl(oauthTokenUrl, 'SAP_OAUTH_TOKEN_URL');
    } catch (err) {
      configError = err instanceof Error ? err.message : 'Invalid SAP_OAUTH_TOKEN_URL.';
    }
  }

  const configured = missingVars.length === 0 && !configError && parsedBase !== null;

  const status: SapStatusSummary = {
    configured,
    host: parsedBase ? parsedBase.host : null,
    client,
    authType,
    missingVars,
    configError,
    services,
  };

  if (!configured || !parsedBase) {
    return { config: null, status };
  }

  return {
    status,
    config: {
      baseUrl: parsedBase.origin + parsedBase.pathname.replace(/\/+$/, ''),
      host: parsedBase.host,
      client,
      authType,
      username,
      password,
      apiKey,
      oauthTokenUrl,
      oauthClientId,
      oauthClientSecret,
      oauthScope,
      services,
    },
  };
}

export function getSapStatus(): SapStatusSummary {
  return readSapConfig().status;
}

async function getAuthHeaders(config: ResolvedSapConfig): Promise<Record<string, string>> {
  if (config.authType === 'apikey') {
    return {
      APIKey: config.apiKey,
    };
  }

  if (config.authType === 'basic') {
    const encoded = Buffer.from(`${config.username}:${config.password}`, 'utf8').toString('base64');
    return {
      Authorization: `Basic ${encoded}`,
    };
  }

  // OAuth 2.0 Client Credentials flow
  const now = Date.now();
  if (oauthCache && now < oauthCache.expiresAt) {
    return {
      Authorization: `Bearer ${oauthCache.token}`,
    };
  }

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: config.oauthClientId,
    client_secret: config.oauthClientSecret,
  });
  if (config.oauthScope) {
    body.set('scope', config.oauthScope);
  }

  const tokenRes = await fetch(config.oauthTokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(15000),
  });

  if (!tokenRes.ok) {
    throw new Error(`SAP OAuth token request failed (HTTP ${tokenRes.status}).`);
  }

  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!tokenJson.access_token) {
    throw new Error('SAP OAuth endpoint did not return an access_token.');
  }

  const expiresInSec = Math.max(Number(tokenJson.expires_in || 600) - 60, 30);
  oauthCache = {
    token: tokenJson.access_token,
    expiresAt: now + expiresInSec * 1000,
  };

  return {
    Authorization: `Bearer ${oauthCache.token}`,
  };
}

function buildSapUrl(config: ResolvedSapConfig, relativePath: string, query?: Record<string, string>): string {
  const url = new URL(`${config.baseUrl}${relativePath}`);
  if (config.client) {
    url.searchParams.set('sap-client', config.client);
  }
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      url.searchParams.set(k, v);
    }
  }
  return url.toString();
}

function extractCookieHeader(res: Response): string {
  const headersWithGetSetCookie = res.headers as Headers & {
    getSetCookie?: () => string[];
  };
  const setCookies =
    typeof headersWithGetSetCookie.getSetCookie === 'function'
      ? headersWithGetSetCookie.getSetCookie()
      : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie') as string]
        : [];

  return setCookies
    .map((cookie) => cookie.split(';')[0]?.trim())
    .filter(Boolean)
    .join('; ');
}

async function fetchCsrfToken(
  config: ResolvedSapConfig,
  servicePath: string,
  authHeaders: Record<string, string>
): Promise<{ token: string | null; cookies: string }> {
  const url = buildSapUrl(config, `${servicePath}/$metadata`);
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      ...authHeaders,
      'x-csrf-token': 'Fetch',
      Accept: 'application/xml, application/json',
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    throw new Error(`SAP Gateway CSRF handshake failed (HTTP ${res.status}).`);
  }

  return {
    token: res.headers.get('x-csrf-token'),
    cookies: extractCookieHeader(res),
  };
}

function extractSapErrorMessage(rawText: string, status: number, host?: string): string {
  if (status === 405 && host && host.toLowerCase().includes('sandbox.api.sap.com')) {
    return "Connected to SAP's public sandbox (sandbox.api.sap.com), which is read-only and blocks POST writes (HTTP 405). Try 'Pull Materials ← SAP' for live reads, or point SAP_BASE_URL to your company's SAP S/4HANA / ECC tenant to push PRs, POs, and GRNs.";
  }
  if (status === 405) {
    return 'SAP Gateway returned HTTP 405 Method Not Allowed. Verify the OData service supports POST and is activated in /IWFND/MAINT_SERVICE.';
  }
  try {
    const parsed = JSON.parse(rawText) as {
      error?: { message?: { value?: string } | string };
    };
    const msg = parsed?.error?.message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim().slice(0, 300);
    if (msg && typeof msg === 'object' && typeof msg.value === 'string' && msg.value.trim()) {
      return msg.value.trim().slice(0, 300);
    }
  } catch {
    // Non-JSON SAP Gateway error response
  }
  return `SAP OData returned HTTP ${status}. Check SAP Gateway logs and OData service activation.`;
}

function toSapODataDate(isoYmd: string): string {
  const clean = isoYmd.trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return `${clean}T00:00:00`;
  }
  return `${new Date().toISOString().slice(0, 10)}T00:00:00`;
}

export async function testSapConnection(): Promise<{
  connected: boolean;
  host: string;
  httpStatus: number;
  latencyMs: number;
  csrfSupported: boolean;
  message: string;
}> {
  const { config, status } = readSapConfig();
  if (!config) {
    throw new Error(
      status.configError ||
        `SAP connection is not configured yet. Add ${status.missingVars.join(', ')} in Settings → Secrets.`
    );
  }

  const startedAt = Date.now();
  const authHeaders = await getAuthHeaders(config);
  const url =
    config.authType === 'apikey'
      ? buildSapUrl(config, `${config.services.materialMaster}/A_Product`, {
          $top: '1',
          $format: 'json',
        })
      : buildSapUrl(config, `${config.services.purchaseRequisition}/$metadata`);

  const res = await fetch(url, {
    method: 'GET',
    headers:
      config.authType === 'apikey'
        ? {
            ...authHeaders,
            Accept: 'application/json',
          }
        : {
            ...authHeaders,
            'x-csrf-token': 'Fetch',
            Accept: 'application/xml, application/json',
          },
    signal: AbortSignal.timeout(15000),
  });

  const latencyMs = Date.now() - startedAt;

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(extractSapErrorMessage(body, res.status, config.host));
  }

  const csrfToken = res.headers.get('x-csrf-token');
  return {
    connected: true,
    host: config.host,
    httpStatus: res.status,
    latencyMs,
    csrfSupported: Boolean(csrfToken && csrfToken.toLowerCase() !== 'required'),
    message: `Connected to SAP Gateway (${config.host}) in ${latencyMs} ms.`,
  };
}

export interface SapPrSyncInput {
  pr_number: string;
  department: string;
  mm_code: string;
  material_name: string;
  material_uom: string;
  plant_code: string;
  storage_location: string;
  delivery_date: string;
  quantity: number;
  currency: string;
  unit_price: number;
  justification: string;
}

export async function pushPurchaseRequisitionToSap(input: SapPrSyncInput): Promise<{
  sapDocumentNumber: string;
  servicePath: string;
  httpStatus: number;
  syncedAt: string;
}> {
  const { config, status } = readSapConfig();
  if (!config) {
    throw new Error(
      status.configError ||
        `SAP connection is not configured yet. Add ${status.missingVars.join(', ')} in Settings → Secrets.`
    );
  }

  const authHeaders = await getAuthHeaders(config);
  const servicePath = config.services.purchaseRequisition;
  const csrf =
    config.authType === 'apikey'
      ? { token: null, cookies: '' }
      : await fetchCsrfToken(config, servicePath, authHeaders);

  const sapPayload = {
    PurchaseRequisitionType: 'NB',
    PurReqnDescription: `${input.pr_number} — ${input.department}`.slice(0, 40),
    to_PurchaseReqnItem: {
      results: [
        {
          PurchaseRequisitionItem: '10',
          PurchaseRequisitionItemText: `${input.material_name}`.slice(0, 40),
          Material: input.mm_code.slice(0, 18),
          Plant: input.plant_code.slice(0, 4),
          StorageLocation: input.storage_location.slice(0, 4),
          RequestedQuantity: String(input.quantity),
          BaseUnit: input.material_uom.slice(0, 3),
          PurchaseRequisitionPrice: String(input.unit_price),
          PurReqnItemCurrency: input.currency.slice(0, 3),
          DeliveryDate: toSapODataDate(input.delivery_date),
          RequisitionerName: input.department.slice(0, 12),
        },
      ],
    },
  };

  const headers: Record<string, string> = {
    ...authHeaders,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (csrf.token) headers['x-csrf-token'] = csrf.token;
  if (csrf.cookies) headers.Cookie = csrf.cookies;

  const url = buildSapUrl(config, `${servicePath}/A_PurchaseRequisitionHeader`);
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(sapPayload),
    signal: AbortSignal.timeout(20000),
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(extractSapErrorMessage(rawText, res.status, config.host));
  }

  let sapDoc = '';
  try {
    const json = JSON.parse(rawText) as {
      d?: { PurchaseRequisition?: string };
      PurchaseRequisition?: string;
    };
    sapDoc = String(json?.d?.PurchaseRequisition || json?.PurchaseRequisition || '').trim();
  } catch {
    // Fallback below
  }

  if (!sapDoc) {
    throw new Error('SAP responded without a PurchaseRequisition document number.');
  }

  return {
    sapDocumentNumber: sapDoc,
    servicePath,
    httpStatus: res.status,
    syncedAt: new Date().toISOString(),
  };
}

export interface SapPoSyncInput {
  po_number: string;
  pr_number: string;
  sap_pr_number?: string | null;
  vendor_code: string;
  mm_code: string;
  material_name: string;
  material_uom: string;
  plant_code: string;
  storage_location: string;
  quantity: number;
  currency: string;
  unit_price: number;
  expected_delivery_date: string;
}

export async function pushPurchaseOrderToSap(input: SapPoSyncInput): Promise<{
  sapDocumentNumber: string;
  servicePath: string;
  httpStatus: number;
  syncedAt: string;
}> {
  const { config, status } = readSapConfig();
  if (!config) {
    throw new Error(
      status.configError ||
        `SAP connection is not configured yet. Add ${status.missingVars.join(', ')} in Settings → Secrets.`
    );
  }

  const authHeaders = await getAuthHeaders(config);
  const servicePath = config.services.purchaseOrder;
  const csrf =
    config.authType === 'apikey'
      ? { token: null, cookies: '' }
      : await fetchCsrfToken(config, servicePath, authHeaders);

  const companyCode = (process.env.SAP_COMPANY_CODE || '1000').trim().slice(0, 4);
  const purchasingOrg = (process.env.SAP_PURCHASING_ORG || '1000').trim().slice(0, 4);
  const purchasingGroup = (process.env.SAP_PURCHASING_GROUP || '001').trim().slice(0, 3);

  const itemPayload: Record<string, unknown> = {
    PurchaseOrderItem: '10',
    PurchaseOrderItemText: input.material_name.slice(0, 40),
    Material: input.mm_code.slice(0, 18),
    Plant: input.plant_code.slice(0, 4),
    StorageLocation: input.storage_location.slice(0, 4),
    OrderQuantity: String(input.quantity),
    PurchaseOrderQuantityUnit: input.material_uom.slice(0, 3),
    NetPriceAmount: String(input.unit_price),
  };

  if (input.sap_pr_number) {
    itemPayload.PurchaseRequisition = input.sap_pr_number.slice(0, 10);
    itemPayload.PurchaseRequisitionItem = '10';
  }

  const sapPayload = {
    CompanyCode: companyCode,
    PurchaseOrderType: 'NB',
    Supplier: input.vendor_code.slice(0, 10),
    PurchasingOrganization: purchasingOrg,
    PurchasingGroup: purchasingGroup,
    DocumentCurrency: input.currency.slice(0, 3),
    to_PurchaseOrderItem: {
      results: [itemPayload],
    },
  };

  const headers: Record<string, string> = {
    ...authHeaders,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (csrf.token) headers['x-csrf-token'] = csrf.token;
  if (csrf.cookies) headers.Cookie = csrf.cookies;

  const url = buildSapUrl(config, `${servicePath}/A_PurchaseOrder`);
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(sapPayload),
    signal: AbortSignal.timeout(20000),
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(extractSapErrorMessage(rawText, res.status, config.host));
  }

  let sapDoc = '';
  try {
    const json = JSON.parse(rawText) as {
      d?: { PurchaseOrder?: string };
      PurchaseOrder?: string;
    };
    sapDoc = String(json?.d?.PurchaseOrder || json?.PurchaseOrder || '').trim();
  } catch {
    // Fallback below
  }

  if (!sapDoc) {
    throw new Error('SAP responded without a PurchaseOrder document number.');
  }

  return {
    sapDocumentNumber: sapDoc,
    servicePath,
    httpStatus: res.status,
    syncedAt: new Date().toISOString(),
  };
}

export interface SapGrnSyncInput {
  po_number: string;
  sap_po_number: string;
  grn_number: string;
  mm_code: string;
  material_uom: string;
  plant_code: string;
  storage_location: string;
  received_quantity: number;
  vendor_invoice_number: string;
}

export async function pushGrnToSap(input: SapGrnSyncInput): Promise<{
  sapDocumentNumber: string;
  servicePath: string;
  httpStatus: number;
  syncedAt: string;
}> {
  const { config, status } = readSapConfig();
  if (!config) {
    throw new Error(
      status.configError ||
        `SAP connection is not configured yet. Add ${status.missingVars.join(', ')} in Settings → Secrets.`
    );
  }

  const authHeaders = await getAuthHeaders(config);
  const servicePath = config.services.materialDocument;
  const csrf =
    config.authType === 'apikey'
      ? { token: null, cookies: '' }
      : await fetchCsrfToken(config, servicePath, authHeaders);

  const todayOData = toSapODataDate(new Date().toISOString().slice(0, 10));

  const sapPayload = {
    DocumentDate: todayOData,
    PostingDate: todayOData,
    GoodsMovementCode: '01',
    ReferenceDocument: (input.vendor_invoice_number || input.grn_number).slice(0, 16),
    MaterialDocumentHeaderText: `${input.grn_number} / ${input.po_number}`.slice(0, 25),
    to_MaterialDocumentItem: {
      results: [
        {
          GoodsMovementType: '101',
          GoodsMovementRefDocType: 'B',
          PurchaseOrder: input.sap_po_number.slice(0, 10),
          PurchaseOrderItem: '10',
          Material: input.mm_code.slice(0, 18),
          Plant: input.plant_code.slice(0, 4),
          StorageLocation: input.storage_location.slice(0, 4),
          QuantityInEntryUnit: String(input.received_quantity),
          EntryUnit: input.material_uom.slice(0, 3),
        },
      ],
    },
  };

  const headers: Record<string, string> = {
    ...authHeaders,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (csrf.token) headers['x-csrf-token'] = csrf.token;
  if (csrf.cookies) headers.Cookie = csrf.cookies;

  const url = buildSapUrl(config, `${servicePath}/A_MaterialDocumentHeader`);
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(sapPayload),
    signal: AbortSignal.timeout(20000),
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(extractSapErrorMessage(rawText, res.status, config.host));
  }

  let sapDoc = '';
  try {
    const json = JSON.parse(rawText) as {
      d?: { MaterialDocument?: string };
      MaterialDocument?: string;
    };
    sapDoc = String(json?.d?.MaterialDocument || json?.MaterialDocument || '').trim();
  } catch {
    // Fallback below
  }

  if (!sapDoc) {
    throw new Error('SAP responded without a MaterialDocument number.');
  }

  return {
    sapDocumentNumber: sapDoc,
    servicePath,
    httpStatus: res.status,
    syncedAt: new Date().toISOString(),
  };
}

export interface PulledSapMaterial {
  mm_code: string;
  name: string;
  uom: string;
  product_type: string;
  storage_location: string;
}

export async function pullMaterialsFromSap(limit = 20): Promise<{
  materials: PulledSapMaterial[];
  servicePath: string;
  fetchedAt: string;
}> {
  const { config, status } = readSapConfig();
  if (!config) {
    throw new Error(
      status.configError ||
        `SAP connection is not configured yet. Add ${status.missingVars.join(', ')} in Settings → Secrets.`
    );
  }

  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 50);
  const authHeaders = await getAuthHeaders(config);
  const servicePath = config.services.materialMaster;

  const url = buildSapUrl(config, `${servicePath}/A_Product`, {
    $top: String(safeLimit),
    $format: 'json',
    $expand: 'to_Description',
  });

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      ...authHeaders,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(20000),
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(extractSapErrorMessage(rawText, res.status, config.host));
  }

  const parsed = JSON.parse(rawText) as {
    d?: { results?: Array<Record<string, unknown>> };
    value?: Array<Record<string, unknown>>;
  };

  const rows = parsed?.d?.results || parsed?.value || [];

  const materials: PulledSapMaterial[] = rows
    .map((row) => {
      const code = String(row.Product || '').trim();
      const descContainer = row.to_Description as
        | { results?: Array<{ ProductDescription?: string; Language?: string }> }
        | Array<{ ProductDescription?: string; Language?: string }>
        | undefined;
      const descList = Array.isArray(descContainer)
        ? descContainer
        : descContainer?.results || [];
      const enDesc =
        descList.find((d) => String(d.Language || '').toUpperCase() === 'EN')?.ProductDescription ||
        descList[0]?.ProductDescription ||
        code;

      return {
        mm_code: code,
        name: String(enDesc || code).trim(),
        uom: String(row.BaseUnit || 'PCS').trim().toUpperCase(),
        product_type: String(row.ProductType || 'ROH').trim().toUpperCase(),
        storage_location: 'WH-PUN-RAW1',
      };
    })
    .filter((m) => m.mm_code.length > 0);

  return {
    materials,
    servicePath,
    fetchedAt: new Date().toISOString(),
  };
}

export type SapDiagnosticProbeId =
  | 'product_get'
  | 'pr_item_get'
  | 'po_get'
  | 'metadata_get'
  | 'pr_post_probe';

export interface SapDiagnosticResult {
  probeId: SapDiagnosticProbeId;
  label: string;
  method: 'GET' | 'POST';
  targetUrl: string;
  environmentType: 'SAP Public Sandbox (Read-Only)' | 'Dedicated SAP Tenant (S/4HANA / ECC)';
  authType: SapAuthType;
  httpStatus: number;
  statusText: string;
  ok: boolean;
  latencyMs: number;
  csrfTokenReceived: boolean;
  expectedSandboxCode: string;
  expectedTenantCode: string;
  diagnosis: string;
  requestHeaders: Record<string, string>;
  responseHeaders: Record<string, string>;
  requestPayload: Record<string, unknown> | null;
  responsePreview: string;
  testedAt: string;
}

const ALLOWED_PROBES = new Set<SapDiagnosticProbeId>([
  'product_get',
  'pr_item_get',
  'po_get',
  'metadata_get',
  'pr_post_probe',
]);

export function isValidSapDiagnosticProbe(value: string): value is SapDiagnosticProbeId {
  return ALLOWED_PROBES.has(value as SapDiagnosticProbeId);
}

function redactHeadersForDisplay(headers: Record<string, string>): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (lower === 'apikey' || lower === 'x-api-key') {
      safe[key] = `[REDACTED — ${value.length} chars]`;
    } else if (lower === 'authorization') {
      const scheme = value.split(' ')[0] || 'Auth';
      safe[key] = `${scheme} [REDACTED]`;
    } else if (lower === 'cookie' || lower === 'set-cookie') {
      safe[key] = '[REDACTED SESSION COOKIE]';
    } else if (lower === 'x-csrf-token' && value.toLowerCase() !== 'fetch') {
      safe[key] = `[TOKEN RECEIVED — ${value.length} chars]`;
    } else {
      safe[key] = value;
    }
  }
  return safe;
}

function collectSafeResponseHeaders(res: Response): Record<string, string> {
  const raw: Record<string, string> = {};
  res.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === 'set-cookie') {
      raw[key] = '[REDACTED SESSION COOKIE]';
    } else if (lower === 'x-csrf-token') {
      raw[key] = value.toLowerCase() === 'required' ? 'Required' : `[ISSUED — ${value.length} chars]`;
    } else {
      raw[key] = value.slice(0, 240);
    }
  });
  return raw;
}

function diagnoseHttpOutcome(
  probeId: SapDiagnosticProbeId,
  httpStatus: number,
  isSandbox: boolean
): string {
  if (httpStatus >= 200 && httpStatus < 300) {
    if (probeId === 'pr_post_probe') {
      return `HTTP ${httpStatus} — SAP accepted the PR deep-insert OData payload and returned a created Purchase Requisition.`;
    }
    return `HTTP ${httpStatus} — Live OData read succeeded. Auth headers, host routing, and OData service activation are verified.`;
  }
  if (httpStatus === 401) {
    return 'HTTP 401 Unauthorized — SAP rejected the credentials. Verify SAP_API_KEY, Basic Auth user/password, or OAuth 2.0 token scope.';
  }
  if (httpStatus === 403) {
    return 'HTTP 403 Forbidden — Authenticated, but missing SAP role authorization or CSRF token validation failed.';
  }
  if (httpStatus === 405) {
    if (isSandbox) {
      return 'HTTP 405 Method Not Allowed — Expected on SAP Public Sandbox (sandbox.api.sap.com), which blocks POST writes. A dedicated S/4HANA / ECC tenant returns HTTP 201 Created for this payload.';
    }
    return 'HTTP 405 Method Not Allowed — This OData entity set does not permit this HTTP method or the service needs activation in /IWFND/MAINT_SERVICE.';
  }
  if (httpStatus === 400) {
    return 'HTTP 400 Bad Request — SAP reached the service, but rejected a field value (e.g., Plant, StorageLocation, Material, or UoM master data mismatch in SAP).';
  }
  if (httpStatus === 404) {
    return 'HTTP 404 Not Found — The configured OData service path is not active on this SAP host.';
  }
  return `HTTP ${httpStatus} — SAP Gateway returned an upstream error. Inspect the response headers and body below.`;
}

export async function runSapDiagnostic(
  probeId: SapDiagnosticProbeId,
  samplePr?: Partial<SapPrSyncInput>
): Promise<SapDiagnosticResult> {
  const { config, status } = readSapConfig();
  if (!config) {
    throw new Error(
      status.configError ||
        `SAP connection is not configured yet. Add ${status.missingVars.join(', ')} in .env or server Secrets.`
    );
  }

  const isSandbox = config.host.toLowerCase().includes('sandbox.api.sap.com');
  const environmentType: SapDiagnosticResult['environmentType'] = isSandbox
    ? 'SAP Public Sandbox (Read-Only)'
    : 'Dedicated SAP Tenant (S/4HANA / ECC)';

  const authHeaders = await getAuthHeaders(config);
  const startedAt = Date.now();

  let label = '';
  let method: 'GET' | 'POST' = 'GET';
  let targetUrl = '';
  let expectedSandboxCode = '200 OK';
  let expectedTenantCode = '200 OK';
  let requestHeaders: Record<string, string> = {
    ...authHeaders,
    Accept: 'application/json',
  };
  let requestPayload: Record<string, unknown> | null = null;
  let csrfTokenReceived = false;

  if (probeId === 'product_get') {
    label = 'GET Material Master (API_PRODUCT_SRV/A_Product)';
    targetUrl = buildSapUrl(config, `${config.services.materialMaster}/A_Product`, {
      $top: '2',
      $format: 'json',
      $expand: 'to_Description',
    });
  } else if (probeId === 'pr_item_get') {
    label = 'GET Purchase Requisition Items (API_PURCHASEREQ_PROCESS_SRV/A_PurchaseRequisitionItem)';
    targetUrl = buildSapUrl(
      config,
      `${config.services.purchaseRequisition}/A_PurchaseRequisitionItem`,
      { $top: '2', $format: 'json' }
    );
  } else if (probeId === 'po_get') {
    label = 'GET Purchase Orders (API_PURCHASEORDER_PROCESS_SRV/A_PurchaseOrder)';
    targetUrl = buildSapUrl(config, `${config.services.purchaseOrder}/A_PurchaseOrder`, {
      $top: '2',
      $format: 'json',
    });
  } else if (probeId === 'metadata_get') {
    label = 'GET OData $metadata & CSRF Handshake';
    targetUrl = buildSapUrl(config, `${config.services.materialMaster}/$metadata`);
    requestHeaders = {
      ...authHeaders,
      Accept: 'application/xml, application/json',
      'x-csrf-token': 'Fetch',
    };
    expectedSandboxCode = '200 OK (or 405 on sandbox proxy)';
    expectedTenantCode = '200 OK + x-csrf-token header';
  } else {
    label = 'POST Purchase Requisition Deep Insert (API_PURCHASEREQ_PROCESS_SRV/A_PurchaseRequisitionHeader)';
    method = 'POST';
    targetUrl = buildSapUrl(
      config,
      `${config.services.purchaseRequisition}/A_PurchaseRequisitionHeader`
    );
    expectedSandboxCode = '405 Method Not Allowed (Read-Only)';
    expectedTenantCode = '201 Created (or 400 if master data differs)';

    const prNo = String(samplePr?.pr_number || 'PR-2026-DIAG').trim();
    const dept = String(samplePr?.department || 'Manufacturing').trim();
    const matName = String(samplePr?.material_name || 'Diagnostic Material Probe').trim();
    const mmCode = String(samplePr?.mm_code || 'MM-RAW-0001').trim();
    const plant = String(samplePr?.plant_code || '1000').trim();
    const sloc = String(samplePr?.storage_location || '0001').trim();
    const qty = Number(samplePr?.quantity) > 0 ? Number(samplePr?.quantity) : 1;
    const uom = String(samplePr?.material_uom || 'PCS').trim();
    const unitPrice = Number(samplePr?.unit_price) > 0 ? Number(samplePr?.unit_price) : 100;
    const currency = String(samplePr?.currency || 'INR').trim();
    const deliveryDate = String(
      samplePr?.delivery_date || new Date().toISOString().slice(0, 10)
    ).trim();

    requestPayload = {
      PurchaseRequisitionType: 'NB',
      PurReqnDescription: `${prNo} — ${dept}`.slice(0, 40),
      to_PurchaseReqnItem: {
        results: [
          {
            PurchaseRequisitionItem: '10',
            PurchaseRequisitionItemText: matName.slice(0, 40),
            Material: mmCode.slice(0, 18),
            Plant: plant.slice(0, 4),
            StorageLocation: sloc.slice(0, 4),
            RequestedQuantity: String(qty),
            BaseUnit: uom.slice(0, 3),
            PurchaseRequisitionPrice: String(unitPrice),
            PurReqnItemCurrency: currency.slice(0, 3),
            DeliveryDate: toSapODataDate(deliveryDate),
            RequisitionerName: dept.slice(0, 12),
          },
        ],
      },
    };

    requestHeaders = {
      ...authHeaders,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };

    if (config.authType !== 'apikey') {
      try {
        const csrf = await fetchCsrfToken(config, config.services.purchaseRequisition, authHeaders);
        if (csrf.token) {
          requestHeaders['x-csrf-token'] = csrf.token;
          csrfTokenReceived = true;
        }
        if (csrf.cookies) {
          requestHeaders.Cookie = csrf.cookies;
        }
      } catch {
        // Proceed so the caller still inspects the live POST response
      }
    }
  }

  const res = await fetch(targetUrl, {
    method,
    headers: requestHeaders,
    body: requestPayload ? JSON.stringify(requestPayload) : undefined,
    signal: AbortSignal.timeout(20000),
  });

  const latencyMs = Date.now() - startedAt;
  const rawBody = await res.text().catch(() => '');

  const respCsrf = res.headers.get('x-csrf-token');
  if (respCsrf && respCsrf.toLowerCase() !== 'required') {
    csrfTokenReceived = true;
  }

  let formattedPreview = rawBody.trim();
  if (formattedPreview) {
    try {
      const parsed = JSON.parse(formattedPreview);
      formattedPreview = JSON.stringify(parsed, null, 2);
    } catch {
      // Keep XML or plain text response as-is
    }
  }
  if (formattedPreview.length > 4000) {
    formattedPreview = `${formattedPreview.slice(0, 4000)}\n... [truncated at 4,000 chars]`;
  }

  return {
    probeId,
    label,
    method,
    targetUrl,
    environmentType,
    authType: config.authType,
    httpStatus: res.status,
    statusText: res.statusText || '',
    ok: res.ok,
    latencyMs,
    csrfTokenReceived,
    expectedSandboxCode,
    expectedTenantCode,
    diagnosis: diagnoseHttpOutcome(probeId, res.status, isSandbox),
    requestHeaders: redactHeadersForDisplay(requestHeaders),
    responseHeaders: collectSafeResponseHeaders(res),
    requestPayload,
    responsePreview: formattedPreview || '(empty response body)',
    testedAt: new Date().toISOString(),
  };
}
