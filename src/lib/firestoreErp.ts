import type { User } from 'firebase/auth';
import { get, push, ref, remove, set, update } from 'firebase/database';
import { handleDatabaseError, OperationType, rtdb } from '../firebase';
import {
  CATEGORY_CODE_MAP,
  CURRENCIES,
  DIRECTOR_THRESHOLD_INR,
  GST_SLABS,
  MATERIAL_CATEGORIES,
  PRIMARY_ADMIN_EMAIL,
  PRIORITIES,
  ROLES,
  UOM_OPTIONS,
  type AccessControlState,
  type AccessPolicyMode,
  type AuditLog,
  type BootstrapPayload,
  type Currency,
  type EmailAccessGrant,
  type EmailEventKey,
  type EmailNotification,
  type EmailRule,
  type ErpSettings,
  type Material,
  type MaterialCategory,
  type PurchaseOrder,
  type PurchaseRequisition,
  type SmtpStatus,
  type Ticket,
  type TicketPriority,
  type UnitOfMeasure,
  type UserRole,
  type Vendor,
} from '../types/erp';

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const HSN_REGEX = /^\d{8}$/;
const EWAY_BILL_REGEX = /^\d{12}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const STAGE_NAMES = [
  '',
  'PO Issued to Vendor',
  'Order Acknowledged',
  'Dispatched / In Transit',
  'Arrived at Warehouse Gate',
  'GRN Verified',
];

const DEFAULT_EMAIL_RULES: Array<{
  event_key: EmailEventKey;
  label: string;
  description: string;
  recipient_override: string;
}> = [
  {
    event_key: 'PR_PENDING_MANAGER',
    label: 'PR Submitted — Tier 1 Manager Alert',
    description:
      'Sent to Department Manager whenever a Ticket is converted or a standalone PR is raised.',
    recipient_override: 'dept.manager@tata-mm.in',
  },
  {
    event_key: 'PR_ESCALATED_DIRECTOR',
    label: 'High-Value PR (> ₹50k) — Director Escalation',
    description:
      'Automatically alerts the Director when Manager approves a PR exceeding ₹50,000.',
    recipient_override: 'director.approvals@tata-mm.in',
  },
  {
    event_key: 'PR_DECISION',
    label: 'PR Final Approval / Rejection Notice',
    description:
      'Notifies Procurement Desk when a Purchase Requisition is finally approved or rejected.',
    recipient_override: 'procurement.desk@tata-mm.in',
  },
  {
    event_key: 'PO_ISSUED_VENDOR',
    label: 'Official PO Issued — Vendor Dispatch Email',
    description:
      'Sends official Purchase Order details (GSTIN, HSN, terms) to the Vendor email with internal CC.',
    recipient_override: 'ap.procurement@tata-mm.in',
  },
  {
    event_key: 'LOGISTICS_DISPATCHED',
    label: 'Shipment Dispatched & e-Way Bill Logged',
    description:
      'Alerts Warehouse Receiving when a PO advances to Dispatched/In Transit with transporter & e-Way Bill.',
    recipient_override: 'warehouse.receiving@tata-mm.in',
  },
  {
    event_key: 'GRN_PO_CLOSED',
    label: 'GRN Verified & PO Permanently Closed',
    description:
      'Sends 3-Way Match closure & payment release confirmation to Vendor and Accounts Payable.',
    recipient_override: 'accounts.payable@tata-mm.in',
  },
];

const activeSeeds = new Set<string>();

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function assertRole(role: UserRole, allowed: UserRole[]): void {
  if (!allowed.includes(role)) {
    throw new Error(
      `Access denied for role "${role}". Switch to ${allowed.join(' or ')} to perform this action.`
    );
  }
}

function nextSequence(codes: string[], prefix: string, padLen = 4): string {
  let maxSeq = 0;
  for (const code of codes) {
    if (!code.startsWith(prefix)) continue;
    const suffix = code.slice(prefix.length);
    const num = Number(suffix);
    if (Number.isInteger(num) && num > maxSeq) maxSeq = num;
  }
  return `${prefix}${String(maxSeq + 1).padStart(padLen, '0')}`;
}

function sortByIsoDesc<T>(items: T[], getDate: (item: T) => string): T[] {
  return [...items].sort((a, b) => getDate(b).localeCompare(getDate(a)));
}

function wsPath(uid: string, subPath = ''): string {
  return subPath ? `workspaces/${uid}/${subPath}` : `workspaces/${uid}`;
}

function mapEntries<T>(raw: Record<string, unknown> | undefined | null): Array<T & { id: string }> {
  if (!raw || typeof raw !== 'object') return [];
  return Object.entries(raw).map(([id, value]) => ({
    ...(value as Record<string, unknown>),
    id,
  })) as Array<T & { id: string }>;
}

function normalizeTicket(raw: Partial<Ticket> & { id: string }): Ticket {
  return {
    id: raw.id,
    ticket_number: raw.ticket_number ?? '',
    subject: raw.subject ?? '',
    department: raw.department ?? '',
    material_id: raw.material_id ?? '',
    mm_code: raw.mm_code ?? '',
    material_name: raw.material_name ?? '',
    material_uom: raw.material_uom ?? 'PCS',
    hsn_code: raw.hsn_code ?? '',
    gst_rate: Number(raw.gst_rate ?? 0),
    quantity: Number(raw.quantity ?? 0),
    priority: raw.priority ?? 'Medium',
    currency: raw.currency ?? 'INR',
    estimated_unit_price: Number(raw.estimated_unit_price ?? 0),
    justification: raw.justification ?? '',
    status: raw.status ?? 'Open',
    linked_pr_number: raw.linked_pr_number ?? null,
    created_by_role: raw.created_by_role ?? 'Employee',
    created_at: raw.created_at ?? '',
  };
}

function derivePlantCode(storageLocation: string): string {
  const upper = storageLocation.toUpperCase();
  if (upper.includes('BLR')) return 'PLT-BLR-01';
  if (upper.includes('CHN')) return 'PLT-CHN-01';
  if (upper.includes('JAM')) return 'PLT-JAM-01';
  if (upper.includes('MUM')) return 'PLT-MUM-01';
  return 'PLT-PUN-01';
}

function defaultDeliveryDate(days = 14): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function normalizePr(raw: Partial<PurchaseRequisition> & { id: string }): PurchaseRequisition {
  const storageLocation = raw.storage_location ?? '';
  return {
    id: raw.id,
    pr_number: raw.pr_number ?? '',
    ticket_id: raw.ticket_id ?? null,
    ticket_number: raw.ticket_number ?? null,
    department: raw.department ?? '',
    material_id: raw.material_id ?? '',
    mm_code: raw.mm_code ?? '',
    material_name: raw.material_name ?? '',
    material_uom: raw.material_uom ?? 'PCS',
    hsn_code: raw.hsn_code ?? '',
    storage_location: storageLocation,
    plant_code: raw.plant_code ?? derivePlantCode(storageLocation),
    delivery_date: raw.delivery_date ?? '',
    quantity: Number(raw.quantity ?? 0),
    currency: raw.currency ?? 'INR',
    unit_price: Number(raw.unit_price ?? 0),
    subtotal: Number(raw.subtotal ?? 0),
    gst_rate: Number(raw.gst_rate ?? 0),
    gst_amount: Number(raw.gst_amount ?? 0),
    grand_total: Number(raw.grand_total ?? 0),
    fx_rate_used: Number(raw.fx_rate_used ?? 84),
    inr_equivalent_total: Number(raw.inr_equivalent_total ?? 0),
    requires_director_approval: Number(raw.requires_director_approval ?? 0),
    justification: raw.justification ?? '',
    status: raw.status ?? 'Pending Manager Approval',
    manager_comment: raw.manager_comment ?? null,
    manager_reviewed_at: raw.manager_reviewed_at ?? null,
    director_comment: raw.director_comment ?? null,
    director_reviewed_at: raw.director_reviewed_at ?? null,
    is_locked: Number(raw.is_locked ?? 0),
    converted_po_number: raw.converted_po_number ?? null,
    sap_pr_number: raw.sap_pr_number ?? null,
    sap_sync_status: raw.sap_sync_status ?? 'Not Synced',
    sap_synced_at: raw.sap_synced_at ?? null,
    sap_error: raw.sap_error ?? null,
    created_by_role: raw.created_by_role ?? 'Employee',
    created_at: raw.created_at ?? '',
  };
}

function normalizePo(raw: Partial<PurchaseOrder> & { id: string }): PurchaseOrder {
  return {
    id: raw.id,
    po_number: raw.po_number ?? '',
    pr_id: raw.pr_id ?? '',
    pr_number: raw.pr_number ?? '',
    vendor_id: raw.vendor_id ?? '',
    vendor_code: raw.vendor_code ?? '',
    vendor_name: raw.vendor_name ?? '',
    vendor_gstin: raw.vendor_gstin ?? '',
    vendor_email: raw.vendor_email ?? '',
    vendor_payment_terms: raw.vendor_payment_terms ?? '',
    vendor_location: raw.vendor_location ?? '',
    material_id: raw.material_id ?? '',
    mm_code: raw.mm_code ?? '',
    material_name: raw.material_name ?? '',
    material_uom: raw.material_uom ?? 'PCS',
    hsn_code: raw.hsn_code ?? '',
    quantity: Number(raw.quantity ?? 0),
    currency: raw.currency ?? 'INR',
    unit_price: Number(raw.unit_price ?? 0),
    subtotal: Number(raw.subtotal ?? 0),
    gst_rate: Number(raw.gst_rate ?? 0),
    gst_amount: Number(raw.gst_amount ?? 0),
    grand_total: Number(raw.grand_total ?? 0),
    fx_rate_used: Number(raw.fx_rate_used ?? 84),
    inr_equivalent_total: Number(raw.inr_equivalent_total ?? 0),
    expected_delivery_date: raw.expected_delivery_date ?? '',
    delivery_location: raw.delivery_location ?? '',
    status: raw.status ?? 'Open',
    logistics_stage: Number(raw.logistics_stage ?? 1),
    transporter_name: raw.transporter_name ?? null,
    awb_number: raw.awb_number ?? null,
    updated_eta: raw.updated_eta ?? null,
    eway_bill_number: raw.eway_bill_number ?? null,
    grn_number: raw.grn_number ?? null,
    received_quantity:
      raw.received_quantity !== undefined && raw.received_quantity !== null
        ? Number(raw.received_quantity)
        : null,
    vendor_invoice_number: raw.vendor_invoice_number ?? null,
    three_way_match: Number(raw.three_way_match ?? 0),
    settlement_notes: raw.settlement_notes ?? null,
    closed_by_role: raw.closed_by_role ?? null,
    closed_at: raw.closed_at ?? null,
    sap_po_number: raw.sap_po_number ?? null,
    sap_grn_number: raw.sap_grn_number ?? null,
    sap_sync_status: raw.sap_sync_status ?? 'Not Synced',
    sap_synced_at: raw.sap_synced_at ?? null,
    sap_error: raw.sap_error ?? null,
    created_by_role: raw.created_by_role ?? 'System Admin',
    created_at: raw.created_at ?? '',
  };
}

function normalizeEmailRule(raw: Partial<EmailRule> & { id: string }): EmailRule {
  return {
    id: raw.id,
    event_key: raw.event_key ?? 'PR_PENDING_MANAGER',
    label: raw.label ?? '',
    description: raw.description ?? '',
    enabled: Number(raw.enabled ?? 1),
    recipient_override: raw.recipient_override ?? null,
    updated_at: raw.updated_at ?? '',
    updated_by: raw.updated_by ?? 'System Admin',
  };
}

function normalizeEmailNotification(
  raw: Partial<EmailNotification> & { id: string }
): EmailNotification {
  return {
    id: raw.id,
    event_key: raw.event_key ?? 'PO_ISSUED_VENDOR',
    document_id: raw.document_id ?? '',
    recipient_email: raw.recipient_email ?? '',
    cc_email: raw.cc_email ?? null,
    subject: raw.subject ?? '',
    body_text: raw.body_text ?? '',
    delivery_status: raw.delivery_status ?? 'Logged (SMTP Preview)',
    provider_message_id: raw.provider_message_id ?? null,
    error_message: raw.error_message ?? null,
    triggered_by_role: raw.triggered_by_role ?? 'System Admin',
    created_at: raw.created_at ?? '',
  };
}

const SMTP_API_BASE = String(import.meta.env.VITE_API_BASE_URL || '')
  .trim()
  .replace(/\/+$/, '');

function hasSmtpBackend(): boolean {
  if (SMTP_API_BASE) return true;
  if (typeof window === 'undefined') return true;
  return !window.location.hostname.endsWith('.github.io');
}

async function fetchSmtpStatus(): Promise<SmtpStatus> {
  if (hasSmtpBackend()) {
    try {
      const res = await fetch(`${SMTP_API_BASE}/api/smtp/status`);
      if (res.ok) {
        return (await res.json()) as SmtpStatus;
      }
    } catch {
      // Fallback when running purely client-side
    }
  }
  return {
    configured: false,
    host: null,
    from: 'TATA MM ERP <noreply@tata-mm.example>',
  };
}

async function relaySmtpEmail(payload: {
  to: string;
  cc: string | null;
  subject: string;
  documentId: string;
  bodyText: string;
}): Promise<{
  status: 'Sent via SMTP' | 'Logged (SMTP Preview)' | 'Failed';
  messageId: string | null;
  errorMessage: string | null;
}> {
  if (hasSmtpBackend()) {
    try {
      const res = await fetch(`${SMTP_API_BASE}/api/smtp/deliver`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        return (await res.json()) as {
          status: 'Sent via SMTP' | 'Logged (SMTP Preview)' | 'Failed';
          messageId: string | null;
          errorMessage: string | null;
        };
      }
    } catch {
      // Graceful preview fallback
    }
  }
  return {
    status: 'Logged (SMTP Preview)',
    messageId: null,
    errorMessage: null,
  };
}

function createSeededWorkspace(user: User) {
  const uid = user.uid;
  const nowIso = new Date().toISOString();
  const todayPlus = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  };

  const matRawId = 'mat_raw_0001';
  const matItId = 'mat_it_0001';
  const matMroId = 'mat_mro_0001';
  const matPkgId = 'mat_pkg_0001';

  const vndBharatId = 'vnd_0001';
  const vndGlobalId = 'vnd_0002';
  const vndDeccanId = 'vnd_0003';

  const pr1Sub = round2(2 * 1100);
  const pr1Gst = round2(pr1Sub * 0.18);
  const pr1Grand = round2(pr1Sub + pr1Gst);
  const pr1Inr = round2(pr1Grand * 84);

  const pr2Sub = round2(2 * 14500);
  const pr2Gst = round2(pr2Sub * 0.18);
  const pr2Grand = round2(pr2Sub + pr2Gst);

  const pr3Sub = round2(400 * 285);
  const pr3Gst = round2(pr3Sub * 0.18);
  const pr3Grand = round2(pr3Sub + pr3Gst);

  const pr4Sub = round2(150 * 180);
  const pr4Gst = round2(pr4Sub * 0.12);
  const pr4Grand = round2(pr4Sub + pr4Gst);

  const po2Sub = round2(100 * 180);
  const po2Gst = round2(po2Sub * 0.12);
  const po2Grand = round2(po2Sub + po2Gst);

  const emailRules: Record<string, Record<string, unknown>> = {};
  for (const r of DEFAULT_EMAIL_RULES) {
    emailRules[r.event_key] = {
      ownerId: uid,
      event_key: r.event_key,
      label: r.label,
      description: r.description,
      enabled: 1,
      recipient_override: r.recipient_override,
      updated_at: nowIso,
      updated_by: 'System Admin',
    };
  }

  return {
    profile: {
      uid,
      email: user.email || `${uid}@tata-mm.in`,
      displayName: (user.displayName || user.email?.split('@')[0] || 'TATA MM User').slice(0, 120),
      role: 'user',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    settings: {
      ownerId: uid,
      fxRateUsdInr: 84,
      approvalThresholdInr: DIRECTOR_THRESHOLD_INR,
      seeded: true,
      updatedBy: 'System Admin',
      updatedAtIso: nowIso,
    },
    emailRules,
    materials: {
      [matRawId]: {
        ownerId: uid,
        mm_code: 'MM-RAW-0001',
        name: '304 Stainless Steel Cold-Rolled Sheets (2mm)',
        category: 'Raw Material',
        uom: 'KG',
        hsn_code: '72193310',
        gst_rate: 18,
        standard_price_inr: 285,
        storage_location: 'WH-PUN-RAW1',
        created_at: nowIso,
      },
      [matItId]: {
        ownerId: uid,
        mm_code: 'MM-IT-0001',
        name: 'Enterprise Rack Workstation (Xeon / 64GB ECC)',
        category: 'IT Hardware',
        uom: 'PCS',
        hsn_code: '84715000',
        gst_rate: 18,
        standard_price_inr: 92000,
        storage_location: 'WH-BLR-IT02',
        created_at: nowIso,
      },
      [matMroId]: {
        ownerId: uid,
        mm_code: 'MM-MRO-0001',
        name: 'High-Precision CNC Servo Spindle Bearing Kit',
        category: 'MRO',
        uom: 'PCS',
        hsn_code: '84821011',
        gst_rate: 18,
        standard_price_inr: 14500,
        storage_location: 'WH-PUN-MRO1',
        created_at: nowIso,
      },
      [matPkgId]: {
        ownerId: uid,
        mm_code: 'MM-PKG-0001',
        name: '5-Ply Export Corrugated Heavy-Duty Cartons',
        category: 'Packaging',
        uom: 'BOX',
        hsn_code: '48191010',
        gst_rate: 12,
        standard_price_inr: 180,
        storage_location: 'WH-CHN-PKG1',
        created_at: nowIso,
      },
    },
    vendors: {
      [vndBharatId]: {
        ownerId: uid,
        vendor_code: 'VND-0001',
        name: 'Bharat Precision Alloys Pvt. Ltd.',
        gstin: '27AABCB4512K1Z5',
        email: 'orders@bharatprecision.in',
        payment_terms: 'Net 30',
        currency: 'INR',
        location: 'Pune, Maharashtra',
        created_at: nowIso,
      },
      [vndGlobalId]: {
        ownerId: uid,
        vendor_code: 'VND-0002',
        name: 'Pacific Silicon Systems Inc.',
        gstin: 'URP-EXPORT',
        email: 'exports@pacificsilicon.us',
        payment_terms: 'Net 45',
        currency: 'USD',
        location: 'San Jose, USA',
        created_at: nowIso,
      },
      [vndDeccanId]: {
        ownerId: uid,
        vendor_code: 'VND-0003',
        name: 'Deccan Industrial Packaging LLP',
        gstin: '29AABCD7821M1Z2',
        email: 'dispatch@deccanpack.in',
        payment_terms: 'Net 15',
        currency: 'INR',
        location: 'Bengaluru, Karnataka',
        created_at: nowIso,
      },
    },
    tickets: {
      tkt_1001: {
        ownerId: uid,
        ticket_number: 'TKT-1001',
        subject: 'Urgent 304 SS Sheet replenishment for Assembly Line-2',
        department: 'Manufacturing Operations',
        material_id: matRawId,
        mm_code: 'MM-RAW-0001',
        material_name: '304 Stainless Steel Cold-Rolled Sheets (2mm)',
        material_uom: 'KG',
        hsn_code: '72193310',
        gst_rate: 18,
        quantity: 250,
        priority: 'High',
        currency: 'INR',
        estimated_unit_price: 285,
        justification:
          'Safety stock reached minimum reorder point ahead of Q2 chassis fabrication schedule.',
        status: 'Open',
        linked_pr_number: null,
        created_by_role: 'Employee',
        created_at: nowIso,
      },
      tkt_1002: {
        ownerId: uid,
        ticket_number: 'TKT-1002',
        subject: 'Export cartons for Bengaluru dispatch bay',
        department: 'Warehouse & Dispatch',
        material_id: matPkgId,
        mm_code: 'MM-PKG-0001',
        material_name: '5-Ply Export Corrugated Heavy-Duty Cartons',
        material_uom: 'BOX',
        hsn_code: '48191010',
        gst_rate: 12,
        quantity: 120,
        priority: 'Medium',
        currency: 'INR',
        estimated_unit_price: 180,
        justification:
          'Standard monthly export packaging replenishment for EU/US consignments.',
        status: 'Open',
        linked_pr_number: null,
        created_by_role: 'Employee',
        created_at: nowIso,
      },
    },
    requisitions: {
      pr_0001: {
        ownerId: uid,
        pr_number: 'PR-2026-0001',
        ticket_id: null,
        ticket_number: null,
        department: 'IT Infrastructure',
        material_id: matItId,
        mm_code: 'MM-IT-0001',
        material_name: 'Enterprise Rack Workstation (Xeon / 64GB ECC)',
        material_uom: 'PCS',
        hsn_code: '84715000',
        storage_location: 'WH-BLR-IT02',
        plant_code: 'PLT-BLR-01',
        delivery_date: todayPlus(18),
        quantity: 2,
        currency: 'USD',
        unit_price: 1100,
        subtotal: pr1Sub,
        gst_rate: 18,
        gst_amount: pr1Gst,
        grand_total: pr1Grand,
        fx_rate_used: 84,
        inr_equivalent_total: pr1Inr,
        requires_director_approval: 1,
        justification:
          'CAD/CAM simulation workstations for Pune R&D structural engineering cluster.',
        status: 'Pending Director Approval',
        manager_comment:
          'Verified R&D budget code. Escalating > ₹50,000 USD order for Director Tier 2 sign-off.',
        manager_reviewed_at: nowIso,
        director_comment: null,
        director_reviewed_at: null,
        is_locked: 0,
        converted_po_number: null,
        created_by_role: 'System Admin',
        created_at: nowIso,
      },
      pr_0002: {
        ownerId: uid,
        pr_number: 'PR-2026-0002',
        ticket_id: null,
        ticket_number: null,
        department: 'Plant Maintenance (MRO)',
        material_id: matMroId,
        mm_code: 'MM-MRO-0001',
        material_name: 'High-Precision CNC Servo Spindle Bearing Kit',
        material_uom: 'PCS',
        hsn_code: '84821011',
        storage_location: 'WH-PUN-MRO1',
        plant_code: 'PLT-PUN-01',
        delivery_date: todayPlus(12),
        quantity: 2,
        currency: 'INR',
        unit_price: 14500,
        subtotal: pr2Sub,
        gst_rate: 18,
        gst_amount: pr2Gst,
        grand_total: pr2Grand,
        fx_rate_used: 84,
        inr_equivalent_total: pr2Grand,
        requires_director_approval: 0,
        justification:
          'Preventive maintenance overhaul scheduled for CNC Milling Bay 4.',
        status: 'Pending Manager Approval',
        manager_comment: null,
        manager_reviewed_at: null,
        director_comment: null,
        director_reviewed_at: null,
        is_locked: 0,
        converted_po_number: null,
        created_by_role: 'Employee',
        created_at: nowIso,
      },
      pr_0003: {
        ownerId: uid,
        pr_number: 'PR-2026-0003',
        ticket_id: null,
        ticket_number: null,
        department: 'Manufacturing Operations',
        material_id: matRawId,
        mm_code: 'MM-RAW-0001',
        material_name: '304 Stainless Steel Cold-Rolled Sheets (2mm)',
        material_uom: 'KG',
        hsn_code: '72193310',
        storage_location: 'WH-PUN-RAW1',
        plant_code: 'PLT-PUN-01',
        delivery_date: todayPlus(9),
        quantity: 400,
        currency: 'INR',
        unit_price: 285,
        subtotal: pr3Sub,
        gst_rate: 18,
        gst_amount: pr3Gst,
        grand_total: pr3Grand,
        fx_rate_used: 84,
        inr_equivalent_total: pr3Grand,
        requires_director_approval: 1,
        justification:
          'Bulk 304 SS sheet lot for EV battery enclosure fabrication.',
        status: 'Approved',
        manager_comment:
          'Approved manufacturing demand for Line-2 EV enclosure production.',
        manager_reviewed_at: nowIso,
        director_comment:
          'Director Tier 2 sign-off granted for Q2 alloy bulk purchase.',
        director_reviewed_at: nowIso,
        is_locked: 1,
        converted_po_number: 'PO-2026-0001',
        created_by_role: 'System Admin',
        created_at: nowIso,
      },
      pr_0004: {
        ownerId: uid,
        pr_number: 'PR-2026-0004',
        ticket_id: null,
        ticket_number: null,
        department: 'Warehouse & Dispatch',
        material_id: matPkgId,
        mm_code: 'MM-PKG-0001',
        material_name: '5-Ply Export Corrugated Heavy-Duty Cartons',
        material_uom: 'BOX',
        hsn_code: '48191010',
        storage_location: 'WH-CHN-PKG1',
        plant_code: 'PLT-CHN-01',
        delivery_date: todayPlus(14),
        quantity: 150,
        currency: 'INR',
        unit_price: 180,
        subtotal: pr4Sub,
        gst_rate: 12,
        gst_amount: pr4Gst,
        grand_total: pr4Grand,
        fx_rate_used: 84,
        inr_equivalent_total: pr4Grand,
        requires_director_approval: 0,
        justification:
          'Approved export packaging stock replenishment for Chennai hub.',
        status: 'Approved',
        manager_comment:
          'Within Tier 1 limit (≤ ₹50,000). Approved for immediate PO issuance.',
        manager_reviewed_at: nowIso,
        director_comment: null,
        director_reviewed_at: null,
        is_locked: 1,
        converted_po_number: null,
        created_by_role: 'Department Manager',
        created_at: nowIso,
      },
    },
    purchaseOrders: {
      po_0001: {
        ownerId: uid,
        po_number: 'PO-2026-0001',
        pr_id: 'pr_0003',
        pr_number: 'PR-2026-0003',
        vendor_id: vndBharatId,
        vendor_code: 'VND-0001',
        vendor_name: 'Bharat Precision Alloys Pvt. Ltd.',
        vendor_gstin: '27AABCB4512K1Z5',
        vendor_email: 'orders@bharatprecision.in',
        vendor_payment_terms: 'Net 30',
        vendor_location: 'Pune, Maharashtra',
        material_id: matRawId,
        mm_code: 'MM-RAW-0001',
        material_name: '304 Stainless Steel Cold-Rolled Sheets (2mm)',
        material_uom: 'KG',
        hsn_code: '72193310',
        quantity: 400,
        currency: 'INR',
        unit_price: 285,
        subtotal: pr3Sub,
        gst_rate: 18,
        gst_amount: pr3Gst,
        grand_total: pr3Grand,
        fx_rate_used: 84,
        inr_equivalent_total: pr3Grand,
        expected_delivery_date: todayPlus(5),
        delivery_location: 'WH-PUN-RAW1',
        status: 'Open',
        logistics_stage: 3,
        transporter_name: 'Blue Dart Surface Express',
        awb_number: 'BDX-884920144',
        updated_eta: todayPlus(3),
        eway_bill_number: '341098276512',
        grn_number: null,
        received_quantity: null,
        vendor_invoice_number: null,
        three_way_match: 0,
        settlement_notes: null,
        closed_by_role: null,
        closed_at: null,
        created_by_role: 'System Admin',
        created_at: nowIso,
      },
      po_0002: {
        ownerId: uid,
        po_number: 'PO-2026-0002',
        pr_id: 'pr_0004',
        pr_number: 'PR-2026-0004',
        vendor_id: vndDeccanId,
        vendor_code: 'VND-0003',
        vendor_name: 'Deccan Industrial Packaging LLP',
        vendor_gstin: '29AABCD7821M1Z2',
        vendor_email: 'dispatch@deccanpack.in',
        vendor_payment_terms: 'Net 15',
        vendor_location: 'Bengaluru, Karnataka',
        material_id: matPkgId,
        mm_code: 'MM-PKG-0001',
        material_name: '5-Ply Export Corrugated Heavy-Duty Cartons',
        material_uom: 'BOX',
        hsn_code: '48191010',
        quantity: 100,
        currency: 'INR',
        unit_price: 180,
        subtotal: po2Sub,
        gst_rate: 12,
        gst_amount: po2Gst,
        grand_total: po2Grand,
        fx_rate_used: 84,
        inr_equivalent_total: po2Grand,
        expected_delivery_date: todayPlus(-1),
        delivery_location: 'WH-CHN-PKG1',
        status: 'Closed',
        logistics_stage: 5,
        transporter_name: 'TCI Freight Express',
        awb_number: 'TCI-77219033',
        updated_eta: todayPlus(-1),
        eway_bill_number: null,
        grn_number: 'GRN-2026-0001',
        received_quantity: 100,
        vendor_invoice_number: 'DIP-GST-2026-441',
        three_way_match: 1,
        settlement_notes:
          'All 100 export cartons inspected and verified with zero damage. 3-Way Match cleared for AP.',
        closed_by_role: 'System Admin',
        closed_at: nowIso,
        created_by_role: 'System Admin',
        created_at: nowIso,
      },
    },
    auditLogs: {
      log_init_0001: {
        ownerId: uid,
        timestamp: nowIso,
        role: 'System Admin',
        action: 'WORKSPACE_INITIALIZED',
        module: 'Compliance',
        document_id: 'TATA-MM-RTDB',
        details:
          'Initialized TATA MM ERP workspace in Firebase Realtime Database with TATA MM master catalog, Indian GSTIN/HSN rules, and 2-tier approval governance.',
      },
    },
    emailNotifications: {
      email_init_0001: {
        ownerId: uid,
        event_key: 'PO_ISSUED_VENDOR',
        document_id: 'PO-2026-0001',
        recipient_email: 'orders@bharatprecision.in',
        cc_email: 'ap.procurement@tata-mm.in',
        subject: '[Official PO] PO-2026-0001 Issued — MM-RAW-0001 (INR 134,520.00)',
        body_text:
          'Official Purchase Order PO-2026-0001 has been issued to Bharat Precision Alloys Pvt. Ltd. (GSTIN: 27AABCB4512K1Z5) for 400 KG of MM-RAW-0001 (HSN 72193310, 18% GST). Dispatched with 12-digit GST e-Way Bill 341098276512.',
        delivery_status: 'Logged (SMTP Preview)',
        provider_message_id: null,
        error_message: null,
        triggered_by_role: 'System Admin',
        created_at: nowIso,
      },
    },
  };
}

export async function fetchWorkspaceData(user: User): Promise<BootstrapPayload> {
  const uid = user.uid;
  const rootPath = wsPath(uid);
  const rootRef = ref(rtdb, rootPath);

  let workspace: Record<string, unknown> | null = null;
  try {
    const snap = await get(rootRef);
    if (snap.exists()) {
      workspace = snap.val() as Record<string, unknown>;
    }
  } catch (err) {
    handleDatabaseError(err, OperationType.GET, rootPath);
  }

  if (!workspace || !workspace.settings) {
    if (!activeSeeds.has(uid)) {
      activeSeeds.add(uid);
      try {
        const seeded = createSeededWorkspace(user);
        await set(rootRef, seeded);
        workspace = seeded as unknown as Record<string, unknown>;
      } catch (err) {
        handleDatabaseError(err, OperationType.WRITE, rootPath);
      } finally {
        activeSeeds.delete(uid);
      }
    } else {
      try {
        const retrySnap = await get(rootRef);
        workspace = (retrySnap.val() as Record<string, unknown>) || createSeededWorkspace(user);
      } catch (err) {
        handleDatabaseError(err, OperationType.GET, rootPath);
      }
    }
  }

  const smtpStatus = await fetchSmtpStatus();

  const settingsRaw = (workspace?.settings ?? {}) as {
    fxRateUsdInr?: number;
    approvalThresholdInr?: number;
    updatedAtIso?: string;
    updatedBy?: string;
  };

  const settings: ErpSettings = {
    fxRateUsdInr: Number(settingsRaw.fxRateUsdInr ?? 84),
    approvalThresholdInr: Number(
      settingsRaw.approvalThresholdInr ?? DIRECTOR_THRESHOLD_INR
    ),
    updatedAt: settingsRaw.updatedAtIso ?? new Date().toISOString(),
    updatedBy: settingsRaw.updatedBy ?? 'System Admin',
  };

  const materials = sortByIsoDesc(
    mapEntries<Material>(workspace?.materials as Record<string, unknown>),
    (m) => m.created_at
  );
  const vendors = sortByIsoDesc(
    mapEntries<Vendor>(workspace?.vendors as Record<string, unknown>),
    (v) => v.created_at
  );
  const tickets = sortByIsoDesc(
    mapEntries<Partial<Ticket>>(workspace?.tickets as Record<string, unknown>).map(
      normalizeTicket
    ),
    (t) => t.created_at
  );
  const requisitions = sortByIsoDesc(
    mapEntries<Partial<PurchaseRequisition>>(
      workspace?.requisitions as Record<string, unknown>
    ).map(normalizePr),
    (r) => r.created_at
  );
  const purchaseOrders = sortByIsoDesc(
    mapEntries<Partial<PurchaseOrder>>(
      workspace?.purchaseOrders as Record<string, unknown>
    ).map(normalizePo),
    (p) => p.created_at
  );
  const auditLogs = sortByIsoDesc(
    mapEntries<AuditLog>(workspace?.auditLogs as Record<string, unknown>),
    (a) => a.timestamp
  );
  const emailRules = mapEntries<Partial<EmailRule>>(
    workspace?.emailRules as Record<string, unknown>
  )
    .map(normalizeEmailRule)
    .sort((a, b) => a.event_key.localeCompare(b.event_key));
  const emailNotifications = sortByIsoDesc(
    mapEntries<Partial<EmailNotification>>(
      workspace?.emailNotifications as Record<string, unknown>
    ).map(normalizeEmailNotification),
    (e) => e.created_at
  );

  const pendingDirectorList = requisitions.filter(
    (r) => r.status === 'Pending Director Approval'
  );
  const openPoList = purchaseOrders.filter((po) => po.status === 'Open');

  const kpis = {
    openTickets: tickets.filter((t) => t.status === 'Open').length,
    pendingManagerPrs: requisitions.filter(
      (r) => r.status === 'Pending Manager Approval'
    ).length,
    pendingDirectorPrs: pendingDirectorList.length,
    pendingDirectorValueInr: round2(
      pendingDirectorList.reduce((acc, r) => acc + r.inr_equivalent_total, 0)
    ),
    activeOpenPos: openPoList.length,
    openPoValueInr: round2(
      openPoList.reduce((acc, po) => acc + po.inr_equivalent_total, 0)
    ),
    closedPos: purchaseOrders.filter((po) => po.status === 'Closed').length,
    emailsDispatched: emailNotifications.length,
  };

  const accessControl = await loadAccessControlForWorkspace(user, workspace);

  return {
    settings,
    materials,
    vendors,
    tickets,
    requisitions,
    purchaseOrders,
    auditLogs,
    emailRules,
    emailNotifications,
    smtpStatus,
    kpis,
    accessControl,
  };
}

async function appendAuditLog(params: {
  uid: string;
  role: UserRole;
  action: string;
  module: string;
  documentId: string;
  details: string;
  timestamp: string;
}): Promise<void> {
  const path = wsPath(params.uid, 'auditLogs');
  const itemRef = push(ref(rtdb, path));
  try {
    await set(itemRef, {
      ownerId: params.uid,
      timestamp: params.timestamp,
      role: params.role,
      action: params.action,
      module: params.module,
      document_id: params.documentId,
      details: params.details.slice(0, 790),
    });
  } catch (err) {
    handleDatabaseError(err, OperationType.CREATE, `${path}/${itemRef.key}`);
  }
}

async function dispatchWorkflowEmail(params: {
  uid: string;
  role: UserRole;
  emailRules: EmailRule[];
  eventKey: EmailEventKey;
  documentId: string;
  defaultRecipient: string;
  ccEmail?: string | null;
  subject: string;
  bodyText: string;
  ignoreRuleToggle?: boolean;
}): Promise<EmailNotification | null> {
  const rule = params.emailRules.find((r) => r.event_key === params.eventKey);
  if (rule && rule.enabled === 0 && !params.ignoreRuleToggle) {
    return null;
  }

  const isVendorPrimary =
    params.eventKey === 'PO_ISSUED_VENDOR' || params.eventKey === 'GRN_PO_CLOSED';

  const recipientEmail = isVendorPrimary
    ? params.defaultRecipient
    : rule?.recipient_override?.trim() || params.defaultRecipient;

  const ccEmail = isVendorPrimary
    ? rule?.recipient_override?.trim() || params.ccEmail || null
    : params.ccEmail || null;

  const delivery = await relaySmtpEmail({
    to: recipientEmail,
    cc: ccEmail,
    subject: params.subject,
    documentId: params.documentId,
    bodyText: params.bodyText,
  });

  const now = new Date().toISOString();
  const path = wsPath(params.uid, 'emailNotifications');
  const itemRef = push(ref(rtdb, path));
  const record = {
    ownerId: params.uid,
    event_key: params.eventKey,
    document_id: params.documentId,
    recipient_email: recipientEmail,
    cc_email: ccEmail,
    subject: params.subject.slice(0, 235),
    body_text: params.bodyText.slice(0, 3950),
    delivery_status: delivery.status,
    provider_message_id: delivery.messageId,
    error_message: delivery.errorMessage,
    triggered_by_role: params.role,
    created_at: now,
  };

  try {
    await set(itemRef, record);
  } catch (err) {
    handleDatabaseError(err, OperationType.CREATE, `${path}/${itemRef.key}`);
  }

  await appendAuditLog({
    uid: params.uid,
    role: params.role,
    action: 'EMAIL_DISPATCHED',
    module: 'Automated Emails',
    documentId: params.documentId,
    details: `[${delivery.status}] Dispatched "${params.subject}" to ${recipientEmail}${ccEmail ? ` (CC: ${ccEmail})` : ''}.`,
    timestamp: now,
  });

  return {
    id: itemRef.key || String(Date.now()),
    event_key: params.eventKey,
    document_id: params.documentId,
    recipient_email: recipientEmail,
    cc_email: ccEmail,
    subject: record.subject,
    body_text: record.body_text,
    delivery_status: delivery.status,
    provider_message_id: delivery.messageId,
    error_message: delivery.errorMessage,
    triggered_by_role: params.role,
    created_at: now,
  };
}

export async function updateFxRate(
  uid: string,
  role: UserRole,
  fxRateUsdInr: number
): Promise<{ fxRateUsdInr: number }> {
  assertRole(role, ['System Admin']);
  if (!Number.isFinite(fxRateUsdInr) || fxRateUsdInr < 10 || fxRateUsdInr > 500) {
    throw new Error('Exchange rate must be a valid number between 10 and 500 INR per USD.');
  }

  const rounded = round2(fxRateUsdInr);
  const now = new Date().toISOString();
  const path = wsPath(uid, 'settings');

  try {
    await update(ref(rtdb, path), {
      fxRateUsdInr: rounded,
      updatedBy: role,
      updatedAtIso: now,
    });
  } catch (err) {
    handleDatabaseError(err, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    uid,
    role,
    action: 'FX_RATE_UPDATED',
    module: 'Compliance',
    documentId: 'FX-USD-INR',
    details: `Updated USD/INR exchange rate to 1 USD = ₹${rounded.toFixed(2)}.`,
    timestamp: now,
  });

  return { fxRateUsdInr: rounded };
}

export async function createMaterial(
  uid: string,
  role: UserRole,
  existingMaterials: Material[],
  input: {
    name: string;
    category: MaterialCategory;
    uom: UnitOfMeasure;
    hsn_code: string;
    gst_rate: number;
    standard_price_inr: number;
    storage_location: string;
  }
): Promise<Material> {
  assertRole(role, ['System Admin']);

  const name = input.name.trim();
  const hsnCode = input.hsn_code.trim();
  const storageLocation = input.storage_location.trim();

  if (name.length < 3 || name.length > 140) {
    throw new Error('Material name must be between 3 and 140 characters.');
  }
  if (!(MATERIAL_CATEGORIES as readonly string[]).includes(input.category)) {
    throw new Error('Invalid material category.');
  }
  if (!(UOM_OPTIONS as readonly string[]).includes(input.uom)) {
    throw new Error('Invalid unit of measure.');
  }
  if (!HSN_REGEX.test(hsnCode)) {
    throw new Error('HSN / SAC code must be exactly 8 numeric digits.');
  }
  if (!(GST_SLABS as readonly number[]).includes(input.gst_rate)) {
    throw new Error('GST rate must be one of 0%, 5%, 12%, 18%, or 28%.');
  }
  if (!Number.isFinite(input.standard_price_inr) || input.standard_price_inr <= 0) {
    throw new Error('Standard valuation price (INR) must be greater than zero.');
  }
  if (storageLocation.length < 2 || storageLocation.length > 60) {
    throw new Error('Warehouse storage location must be between 2 and 60 characters.');
  }

  const prefix = `MM-${CATEGORY_CODE_MAP[input.category]}-`;
  const mmCode = nextSequence(
    existingMaterials.map((m) => m.mm_code),
    prefix
  );
  const now = new Date().toISOString();
  const price = round2(input.standard_price_inr);
  const path = wsPath(uid, 'materials');
  const itemRef = push(ref(rtdb, path));

  try {
    await set(itemRef, {
      ownerId: uid,
      mm_code: mmCode,
      name,
      category: input.category,
      uom: input.uom,
      hsn_code: hsnCode,
      gst_rate: input.gst_rate,
      standard_price_inr: price,
      storage_location: storageLocation,
      created_at: now,
    });
  } catch (err) {
    handleDatabaseError(err, OperationType.CREATE, `${path}/${itemRef.key}`);
  }

  await appendAuditLog({
    uid,
    role,
    action: 'MATERIAL_REGISTERED',
    module: 'Material Master',
    documentId: mmCode,
    details: `Registered ${name} (${input.category}, HSN ${hsnCode}, GST ${input.gst_rate}%, ₹${price}/${input.uom}) at ${storageLocation}.`,
    timestamp: now,
  });

  return {
    id: itemRef.key || mmCode,
    mm_code: mmCode,
    name,
    category: input.category,
    uom: input.uom,
    hsn_code: hsnCode,
    gst_rate: input.gst_rate,
    standard_price_inr: price,
    storage_location: storageLocation,
    created_at: now,
  };
}

export async function createVendor(
  uid: string,
  role: UserRole,
  existingVendors: Vendor[],
  input: {
    name: string;
    currency: Currency;
    gstin: string;
    email: string;
    payment_terms: string;
    location: string;
  }
): Promise<Vendor> {
  assertRole(role, ['System Admin']);

  const name = input.name.trim();
  const gstin = input.gstin.trim().toUpperCase();
  const email = input.email.trim();
  const paymentTerms = input.payment_terms.trim();
  const location = input.location.trim();

  if (name.length < 3 || name.length > 140) {
    throw new Error('Vendor name must be between 3 and 140 characters.');
  }
  if (!(CURRENCIES as readonly string[]).includes(input.currency)) {
    throw new Error('Currency must be INR or USD.');
  }
  if (gstin !== 'URP-EXPORT' && !GSTIN_REGEX.test(gstin)) {
    throw new Error(
      'GSTIN must be a valid 15-character Indian GSTIN (e.g., 27AABCB4512K1Z5) or URP-EXPORT for international USD vendors.'
    );
  }
  if (input.currency === 'INR' && gstin === 'URP-EXPORT') {
    throw new Error(
      'Domestic INR vendors require a valid 15-character Indian GSTIN. Use URP-EXPORT only for international USD vendors.'
    );
  }
  if (!EMAIL_REGEX.test(email)) {
    throw new Error('Please provide a valid vendor email address.');
  }
  if (paymentTerms.length < 2) {
    throw new Error('Payment terms are required.');
  }
  if (location.length < 2) {
    throw new Error('Vendor city/location is required.');
  }

  const vendorCode = nextSequence(
    existingVendors.map((v) => v.vendor_code),
    'VND-'
  );
  const now = new Date().toISOString();
  const path = wsPath(uid, 'vendors');
  const itemRef = push(ref(rtdb, path));

  try {
    await set(itemRef, {
      ownerId: uid,
      vendor_code: vendorCode,
      name,
      gstin,
      email,
      payment_terms: paymentTerms,
      currency: input.currency,
      location,
      created_at: now,
    });
  } catch (err) {
    handleDatabaseError(err, OperationType.CREATE, `${path}/${itemRef.key}`);
  }

  await appendAuditLog({
    uid,
    role,
    action: 'VENDOR_REGISTERED',
    module: 'Compliance',
    documentId: vendorCode,
    details: `Registered vendor ${name} (GSTIN: ${gstin}, Currency: ${input.currency}, Terms: ${paymentTerms}).`,
    timestamp: now,
  });

  return {
    id: itemRef.key || vendorCode,
    vendor_code: vendorCode,
    name,
    gstin,
    email,
    payment_terms: paymentTerms,
    currency: input.currency,
    location,
    created_at: now,
  };
}

export async function createTicket(
  uid: string,
  role: UserRole,
  existingTickets: Ticket[],
  materials: Material[],
  input: {
    subject: string;
    department: string;
    material_id: string;
    quantity: number;
    priority: TicketPriority;
    currency: Currency;
    estimated_unit_price: number;
    justification: string;
  }
): Promise<Ticket> {
  const subject = input.subject.trim();
  const department = input.department.trim();
  const justification = input.justification.trim();
  const material = materials.find((m) => m.id === input.material_id);

  if (subject.length < 4 || subject.length > 160) {
    throw new Error('Ticket subject must be between 4 and 160 characters.');
  }
  if (!department) {
    throw new Error('Department / Cost Center is required.');
  }
  if (!material) {
    throw new Error('Please select a valid Material (MM Code).');
  }
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new Error('Quantity must be greater than zero.');
  }
  if (!(PRIORITIES as readonly string[]).includes(input.priority)) {
    throw new Error('Invalid priority selected.');
  }
  if (!(CURRENCIES as readonly string[]).includes(input.currency)) {
    throw new Error('Currency must be INR or USD.');
  }
  if (!Number.isFinite(input.estimated_unit_price) || input.estimated_unit_price <= 0) {
    throw new Error('Estimated unit price must be greater than zero.');
  }
  if (justification.length < 6) {
    throw new Error('Business justification must be at least 6 characters.');
  }

  const existingNumbers = existingTickets.map((t) => t.ticket_number);
  const ticketNumber =
    existingNumbers.length === 0
      ? 'TKT-1001'
      : nextSequence(existingNumbers, 'TKT-');
  const now = new Date().toISOString();
  const qty = round2(input.quantity);
  const price = round2(input.estimated_unit_price);
  const path = wsPath(uid, 'tickets');
  const itemRef = push(ref(rtdb, path));

  try {
    await set(itemRef, {
      ownerId: uid,
      ticket_number: ticketNumber,
      subject,
      department,
      material_id: material.id,
      mm_code: material.mm_code,
      material_name: material.name,
      material_uom: material.uom,
      hsn_code: material.hsn_code,
      gst_rate: material.gst_rate,
      quantity: qty,
      priority: input.priority,
      currency: input.currency,
      estimated_unit_price: price,
      justification,
      status: 'Open',
      linked_pr_number: null,
      created_by_role: role,
      created_at: now,
    });
  } catch (err) {
    handleDatabaseError(err, OperationType.CREATE, `${path}/${itemRef.key}`);
  }

  await appendAuditLog({
    uid,
    role,
    action: 'TICKET_CREATED',
    module: 'Tickets',
    documentId: ticketNumber,
    details: `Raised ${input.priority} priority ticket for ${qty} ${material.uom} of ${material.mm_code} (${department}, ${input.currency} ${price}/unit).`,
    timestamp: now,
  });

  return {
    id: itemRef.key || ticketNumber,
    ticket_number: ticketNumber,
    subject,
    department,
    material_id: material.id,
    mm_code: material.mm_code,
    material_name: material.name,
    material_uom: material.uom,
    hsn_code: material.hsn_code,
    gst_rate: material.gst_rate,
    quantity: qty,
    priority: input.priority,
    currency: input.currency,
    estimated_unit_price: price,
    justification,
    status: 'Open',
    linked_pr_number: null,
    created_by_role: role,
    created_at: now,
  };
}

export async function convertTicketToPr(
  uid: string,
  role: UserRole,
  ticket: Ticket,
  materials: Material[],
  existingPrs: PurchaseRequisition[],
  fxRate: number,
  emailRules: EmailRule[]
): Promise<PurchaseRequisition> {
  assertRole(role, ['Department Manager', 'System Admin']);

  if (ticket.status !== 'Open') {
    throw new Error(`Ticket ${ticket.ticket_number} is already ${ticket.status}.`);
  }

  const material = materials.find((m) => m.id === ticket.material_id);
  const storageLocation = material?.storage_location ?? 'WH-BLR-01';
  const subtotal = round2(ticket.quantity * ticket.estimated_unit_price);
  const gstAmount = round2((subtotal * ticket.gst_rate) / 100);
  const grandTotal = round2(subtotal + gstAmount);
  const inrEquivalentTotal =
    ticket.currency === 'USD' ? round2(grandTotal * fxRate) : grandTotal;
  const requiresDirector = inrEquivalentTotal > DIRECTOR_THRESHOLD_INR ? 1 : 0;

  const prNumber = nextSequence(
    existingPrs.map((p) => p.pr_number),
    'PR-2026-'
  );
  const now = new Date().toISOString();
  const prKey = push(ref(rtdb, wsPath(uid, 'requisitions'))).key || `pr_${Date.now()}`;

  const prRecord = {
    ownerId: uid,
    pr_number: prNumber,
    ticket_id: ticket.id,
    ticket_number: ticket.ticket_number,
    department: ticket.department,
    material_id: ticket.material_id,
    mm_code: ticket.mm_code,
    material_name: ticket.material_name,
    material_uom: ticket.material_uom,
    hsn_code: ticket.hsn_code,
    storage_location: storageLocation,
    plant_code: derivePlantCode(storageLocation),
    delivery_date: defaultDeliveryDate(14),
    quantity: ticket.quantity,
    currency: ticket.currency,
    unit_price: ticket.estimated_unit_price,
    subtotal,
    gst_rate: ticket.gst_rate,
    gst_amount: gstAmount,
    grand_total: grandTotal,
    fx_rate_used: fxRate,
    inr_equivalent_total: inrEquivalentTotal,
    requires_director_approval: requiresDirector,
    justification: ticket.justification,
    status: 'Pending Manager Approval' as const,
    manager_comment: null,
    manager_reviewed_at: null,
    director_comment: null,
    director_reviewed_at: null,
    is_locked: 0,
    converted_po_number: null,
    created_by_role: role,
    created_at: now,
  };

  try {
    await update(ref(rtdb, wsPath(uid)), {
      [`requisitions/${prKey}`]: prRecord,
      [`tickets/${ticket.id}/status`]: 'Converted to PR',
      [`tickets/${ticket.id}/linked_pr_number`]: prNumber,
    });
  } catch (err) {
    handleDatabaseError(err, OperationType.WRITE, wsPath(uid, `requisitions/${prKey}`));
  }

  await appendAuditLog({
    uid,
    role,
    action: 'TICKET_CONVERTED_TO_PR',
    module: 'Tickets',
    documentId: ticket.ticket_number,
    details: `Converted ${ticket.ticket_number} to ${prNumber} (${ticket.currency} ${grandTotal.toFixed(2)} / ₹${inrEquivalentTotal.toFixed(2)} INR eq). ${requiresDirector ? 'Requires Tier 2 Director sign-off (> ₹50,000).' : 'Eligible for Tier 1 Manager sign-off (≤ ₹50,000).'}`,
    timestamp: now,
  });

  await dispatchWorkflowEmail({
    uid,
    role,
    emailRules,
    eventKey: 'PR_PENDING_MANAGER',
    documentId: prNumber,
    defaultRecipient: 'dept.manager@tata-mm.in',
    subject: `[Approval Needed] ${prNumber} Converted from ${ticket.ticket_number} (${ticket.currency} ${grandTotal.toFixed(2)})`,
    bodyText: `Tier 1 Department Manager Approval Requested\n\nRequisition ${prNumber} was generated from Ticket ${ticket.ticket_number} (${ticket.department}).\n\nMaterial: ${ticket.mm_code} — ${ticket.material_name}\nQuantity: ${ticket.quantity} ${ticket.material_uom} (HSN ${ticket.hsn_code}, GST ${ticket.gst_rate}%)\nGrand Total: ${ticket.currency} ${grandTotal.toFixed(2)} (INR Equiv.: ₹${inrEquivalentTotal.toFixed(2)})\nRouting: ${requiresDirector ? 'Exceeds ₹50,000 — will escalate to Director after Manager approval.' : 'Within ₹50,000 — eligible for Tier 1 Manager final approval.'}\nJustification: ${ticket.justification}`,
  }).catch(() => {});

  return {
    id: prKey,
    ...prRecord,
  };
}

export async function createPurchaseRequisition(
  uid: string,
  role: UserRole,
  existingPrs: PurchaseRequisition[],
  materials: Material[],
  fxRate: number,
  emailRules: EmailRule[],
  input: {
    department: string;
    material_id: string;
    plant_code: string;
    storage_location: string;
    delivery_date: string;
    quantity: number;
    currency: Currency;
    unit_price: number;
    justification: string;
  }
): Promise<PurchaseRequisition> {
  const department = input.department.trim();
  const plantCode = input.plant_code.trim().toUpperCase();
  const storageLocation = input.storage_location.trim().toUpperCase();
  const deliveryDate = input.delivery_date.trim();
  const justification = input.justification.trim();
  const material = materials.find((m) => m.id === input.material_id);

  if (!department) throw new Error('Department / Cost Center is required.');
  if (!material) throw new Error('Please select a valid Material (MM Code).');
  if (plantCode.length < 2 || plantCode.length > 30) {
    throw new Error('Plant Code is required (2–30 characters, e.g. PLT-PUN-01).');
  }
  if (storageLocation.length < 2 || storageLocation.length > 40) {
    throw new Error('Storage Location is required (2–40 characters, e.g. WH-PUN-RAW1).');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) {
    throw new Error('Valid Delivery Date is required (YYYY-MM-DD).');
  }
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new Error('Quantity must be greater than zero.');
  }
  if (!(CURRENCIES as readonly string[]).includes(input.currency)) {
    throw new Error('Currency must be INR or USD.');
  }
  if (!Number.isFinite(input.unit_price) || input.unit_price <= 0) {
    throw new Error('Unit price must be greater than zero.');
  }
  if (justification.length < 6) {
    throw new Error('Business justification must be at least 6 characters.');
  }

  const qty = round2(input.quantity);
  const price = round2(input.unit_price);
  const subtotal = round2(qty * price);
  const gstAmount = round2((subtotal * material.gst_rate) / 100);
  const grandTotal = round2(subtotal + gstAmount);
  const inrEquivalentTotal =
    input.currency === 'USD' ? round2(grandTotal * fxRate) : grandTotal;
  const requiresDirector = inrEquivalentTotal > DIRECTOR_THRESHOLD_INR ? 1 : 0;

  const prNumber = nextSequence(
    existingPrs.map((p) => p.pr_number),
    'PR-2026-'
  );
  const now = new Date().toISOString();
  const path = wsPath(uid, 'requisitions');
  const itemRef = push(ref(rtdb, path));

  const prRecord = {
    ownerId: uid,
    pr_number: prNumber,
    ticket_id: null,
    ticket_number: null,
    department,
    material_id: material.id,
    mm_code: material.mm_code,
    material_name: material.name,
    material_uom: material.uom,
    hsn_code: material.hsn_code,
    storage_location: storageLocation,
    plant_code: plantCode,
    delivery_date: deliveryDate,
    quantity: qty,
    currency: input.currency,
    unit_price: price,
    subtotal,
    gst_rate: material.gst_rate,
    gst_amount: gstAmount,
    grand_total: grandTotal,
    fx_rate_used: fxRate,
    inr_equivalent_total: inrEquivalentTotal,
    requires_director_approval: requiresDirector,
    justification,
    status: 'Pending Manager Approval' as const,
    manager_comment: null,
    manager_reviewed_at: null,
    director_comment: null,
    director_reviewed_at: null,
    is_locked: 0,
    converted_po_number: null,
    created_by_role: role,
    created_at: now,
  };

  try {
    await set(itemRef, prRecord);
  } catch (err) {
    handleDatabaseError(err, OperationType.CREATE, `${path}/${itemRef.key}`);
  }

  await appendAuditLog({
    uid,
    role,
    action: 'PR_CREATED',
    module: 'Requisitions',
    documentId: prNumber,
    details: `Created ${prNumber} for ${qty} ${material.uom} of ${material.mm_code} · Plant ${plantCode} · Storage ${storageLocation} · Delivery ${deliveryDate} (${input.currency} ${grandTotal.toFixed(2)} incl. ${material.gst_rate}% GST; ₹${inrEquivalentTotal.toFixed(2)} INR eq).`,
    timestamp: now,
  });

  await dispatchWorkflowEmail({
    uid,
    role,
    emailRules,
    eventKey: 'PR_PENDING_MANAGER',
    documentId: prNumber,
    defaultRecipient: 'dept.manager@tata-mm.in',
    subject: `[Approval Needed] New ${prNumber} (${input.currency} ${grandTotal.toFixed(2)}) — ${department}`,
    bodyText: `Tier 1 Department Manager Approval Requested\n\nA standalone Purchase Requisition ${prNumber} has been submitted by ${role}.\n\nMaterial: ${material.mm_code} — ${material.name}\nPlant Code: ${plantCode}\nStorage Location: ${storageLocation}\nRequired Delivery Date: ${deliveryDate}\nQuantity: ${qty} ${material.uom} (HSN ${material.hsn_code}, GST ${material.gst_rate}%)\nGrand Total: ${input.currency} ${grandTotal.toFixed(2)} (INR Equiv.: ₹${inrEquivalentTotal.toFixed(2)})\nJustification: ${justification}`,
  }).catch(() => {});

  return {
    id: itemRef.key || prNumber,
    ...prRecord,
  };
}

export async function reviewPurchaseRequisition(
  uid: string,
  role: UserRole,
  pr: PurchaseRequisition,
  decision: 'approve' | 'reject',
  rawComment: string,
  emailRules: EmailRule[]
): Promise<PurchaseRequisition> {
  const comment = rawComment.trim();
  if (comment.length < 4) {
    throw new Error('Mandatory review comment (minimum 4 characters) is required.');
  }
  if (pr.is_locked === 1 || pr.status === 'Approved' || pr.status === 'Rejected') {
    throw new Error(`${pr.pr_number} is locked (${pr.status}) and cannot be modified.`);
  }

  const now = new Date().toISOString();
  const path = wsPath(uid, `requisitions/${pr.id}`);

  if (pr.status === 'Pending Manager Approval') {
    if (role !== 'Department Manager' && role !== 'System Admin') {
      throw new Error(
        `Tier 1 approval requires the Department Manager role (current role: ${role}).`
      );
    }

    const exceedsThreshold = pr.inr_equivalent_total > DIRECTOR_THRESHOLD_INR;
    const nextStatus: PurchaseRequisition['status'] =
      decision === 'reject'
        ? 'Rejected'
        : exceedsThreshold
          ? 'Pending Director Approval'
          : 'Approved';
    const nextLock = decision === 'reject' || !exceedsThreshold ? 1 : 0;

    try {
      await update(ref(rtdb, path), {
        status: nextStatus,
        manager_comment: comment,
        manager_reviewed_at: now,
        is_locked: nextLock,
      });
    } catch (err) {
      handleDatabaseError(err, OperationType.UPDATE, path);
    }

    await appendAuditLog({
      uid,
      role,
      action:
        decision === 'reject'
          ? 'PR_MANAGER_REJECTED'
          : exceedsThreshold
            ? 'PR_ESCALATED_DIRECTOR'
            : 'PR_MANAGER_APPROVED',
      module: 'Requisitions',
      documentId: pr.pr_number,
      details:
        decision === 'reject'
          ? `Tier 1 Manager rejected ${pr.pr_number}. Comment: ${comment}`
          : exceedsThreshold
            ? `Tier 1 Manager approved ₹${pr.inr_equivalent_total.toFixed(2)} INR eq (> ₹50,000). Routed to Director for Tier 2 sign-off. Comment: ${comment}`
            : `Tier 1 Manager granted final approval for ₹${pr.inr_equivalent_total.toFixed(2)} INR eq (≤ ₹50,000). PR locked. Comment: ${comment}`,
      timestamp: now,
    });

    if (nextStatus === 'Pending Director Approval') {
      await dispatchWorkflowEmail({
        uid,
        role,
        emailRules,
        eventKey: 'PR_ESCALATED_DIRECTOR',
        documentId: pr.pr_number,
        defaultRecipient: 'director.approvals@tata-mm.in',
        ccEmail: 'procurement.desk@tata-mm.in',
        subject: `[Action Required] High-Value ${pr.pr_number} (${pr.currency} ${pr.grand_total.toFixed(2)} / ₹${pr.inr_equivalent_total.toFixed(2)}) Pending Director Sign-Off`,
        bodyText: `Tier 2 Director Approval Required\n\nRequisition ${pr.pr_number} (${pr.department}) passed Tier 1 Manager review and exceeds the ₹50,000.00 threshold.\n\nMaterial: ${pr.mm_code} — ${pr.material_name}\nQuantity: ${pr.quantity} ${pr.material_uom} (HSN ${pr.hsn_code})\nGrand Total: ${pr.currency} ${pr.grand_total.toFixed(2)} (INR Equiv.: ₹${pr.inr_equivalent_total.toFixed(2)})\nManager Review Comment: ${comment}`,
      }).catch(() => {});
    } else {
      await dispatchWorkflowEmail({
        uid,
        role,
        emailRules,
        eventKey: 'PR_DECISION',
        documentId: pr.pr_number,
        defaultRecipient: 'procurement.desk@tata-mm.in',
        subject: `[PR ${nextStatus}] ${pr.pr_number} — Tier 1 Manager Decision`,
        bodyText: `Purchase Requisition Decision Notice\n\n${pr.pr_number} (${pr.mm_code} — ${pr.material_name}) has been marked as ${nextStatus} by ${role}.\n\nGrand Total: ${pr.currency} ${pr.grand_total.toFixed(2)} (INR Equiv.: ₹${pr.inr_equivalent_total.toFixed(2)})\nManager Remarks: ${comment}`,
      }).catch(() => {});
    }

    return {
      ...pr,
      status: nextStatus,
      manager_comment: comment,
      manager_reviewed_at: now,
      is_locked: nextLock,
    };
  }

  if (pr.status === 'Pending Director Approval') {
    if (role !== 'Director') {
      throw new Error(
        `Strict Tier 2 Control: Only the "Director" role can approve or reject high-value PRs (> ₹50,000).`
      );
    }

    const nextStatus: PurchaseRequisition['status'] =
      decision === 'approve' ? 'Approved' : 'Rejected';

    try {
      await update(ref(rtdb, path), {
        status: nextStatus,
        director_comment: comment,
        director_reviewed_at: now,
        is_locked: 1,
      });
    } catch (err) {
      handleDatabaseError(err, OperationType.UPDATE, path);
    }

    await appendAuditLog({
      uid,
      role,
      action:
        decision === 'approve' ? 'PR_DIRECTOR_APPROVED' : 'PR_DIRECTOR_REJECTED',
      module: 'Requisitions',
      documentId: pr.pr_number,
      details: `Director ${decision === 'approve' ? 'granted final Tier 2 approval' : 'rejected'} ${pr.pr_number} (₹${pr.inr_equivalent_total.toFixed(2)} INR eq). PR locked. Comment: ${comment}`,
      timestamp: now,
    });

    await dispatchWorkflowEmail({
      uid,
      role,
      emailRules,
      eventKey: 'PR_DECISION',
      documentId: pr.pr_number,
      defaultRecipient: 'procurement.desk@tata-mm.in',
      subject: `[Director ${nextStatus}] High-Value ${pr.pr_number} Ready for ${nextStatus === 'Approved' ? 'PO Generation' : 'Closure'}`,
      bodyText: `Tier 2 Director Final Decision Recorded\n\nRequisition ${pr.pr_number} (${pr.mm_code} — ${pr.material_name}) has been ${nextStatus.toUpperCase()} by the Director and is now locked.\n\nGrand Total: ${pr.currency} ${pr.grand_total.toFixed(2)} (INR Equiv.: ₹${pr.inr_equivalent_total.toFixed(2)})\nDirector Sign-Off Comment: ${comment}`,
    }).catch(() => {});

    return {
      ...pr,
      status: nextStatus,
      director_comment: comment,
      director_reviewed_at: now,
      is_locked: 1,
    };
  }

  throw new Error('PR is not in a reviewable state.');
}

export async function createPurchaseOrder(
  uid: string,
  role: UserRole,
  pr: PurchaseRequisition,
  vendor: Vendor,
  existingPos: PurchaseOrder[],
  expectedDeliveryDate: string,
  deliveryLocation: string,
  emailRules: EmailRule[]
): Promise<PurchaseOrder> {
  assertRole(role, ['System Admin']);

  if (pr.status !== 'Approved') {
    throw new Error(
      `Only fully Approved PRs can be converted to POs. Current status: ${pr.status}.`
    );
  }
  if (pr.converted_po_number) {
    throw new Error(
      `${pr.pr_number} has already been converted to ${pr.converted_po_number}.`
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedDeliveryDate)) {
    throw new Error('Expected delivery date must be in YYYY-MM-DD format.');
  }

  const finalLocation = (deliveryLocation.trim() || pr.storage_location).slice(0, 80);
  const poNumber = nextSequence(
    existingPos.map((po) => po.po_number),
    'PO-2026-'
  );
  const now = new Date().toISOString();
  const poKey =
    push(ref(rtdb, wsPath(uid, 'purchaseOrders'))).key || `po_${Date.now()}`;

  const poRecord = {
    ownerId: uid,
    po_number: poNumber,
    pr_id: pr.id,
    pr_number: pr.pr_number,
    vendor_id: vendor.id,
    vendor_code: vendor.vendor_code,
    vendor_name: vendor.name,
    vendor_gstin: vendor.gstin,
    vendor_email: vendor.email,
    vendor_payment_terms: vendor.payment_terms,
    vendor_location: vendor.location,
    material_id: pr.material_id,
    mm_code: pr.mm_code,
    material_name: pr.material_name,
    material_uom: pr.material_uom,
    hsn_code: pr.hsn_code,
    quantity: pr.quantity,
    currency: pr.currency,
    unit_price: pr.unit_price,
    subtotal: pr.subtotal,
    gst_rate: pr.gst_rate,
    gst_amount: pr.gst_amount,
    grand_total: pr.grand_total,
    fx_rate_used: pr.fx_rate_used,
    inr_equivalent_total: pr.inr_equivalent_total,
    expected_delivery_date: expectedDeliveryDate,
    delivery_location: finalLocation,
    status: 'Open' as const,
    logistics_stage: 1,
    transporter_name: null,
    awb_number: null,
    updated_eta: expectedDeliveryDate,
    eway_bill_number: null,
    grn_number: null,
    received_quantity: null,
    vendor_invoice_number: null,
    three_way_match: 0,
    settlement_notes: null,
    closed_by_role: null,
    closed_at: null,
    created_by_role: role,
    created_at: now,
  };

  try {
    await update(ref(rtdb, wsPath(uid)), {
      [`purchaseOrders/${poKey}`]: poRecord,
      [`requisitions/${pr.id}/converted_po_number`]: poNumber,
    });
  } catch (err) {
    handleDatabaseError(err, OperationType.WRITE, wsPath(uid, `purchaseOrders/${poKey}`));
  }

  await appendAuditLog({
    uid,
    role,
    action: 'PO_ISSUED',
    module: 'Purchase Orders',
    documentId: poNumber,
    details: `Issued ${poNumber} from ${pr.pr_number} for ${pr.mm_code} to ${vendor.name} (GSTIN: ${vendor.gstin}), Total: ${pr.currency} ${pr.grand_total.toFixed(2)}, ETA: ${expectedDeliveryDate}.`,
    timestamp: now,
  });

  await dispatchWorkflowEmail({
    uid,
    role,
    emailRules,
    eventKey: 'PO_ISSUED_VENDOR',
    documentId: poNumber,
    defaultRecipient: vendor.email,
    subject: `[Official PO] ${poNumber} Issued — ${pr.mm_code} (${pr.currency} ${pr.grand_total.toFixed(2)})`,
    bodyText: `Dear ${vendor.name},\n\nPlease accept this automated notification for Official Purchase Order ${poNumber} issued by TATA MM.\n\nVendor GSTIN: ${vendor.gstin}\nMaterial: ${pr.mm_code} — ${pr.material_name}\nHSN / SAC: ${pr.hsn_code} | GST Slab: ${pr.gst_rate}%\nQuantity: ${pr.quantity} ${pr.material_uom} @ ${pr.currency} ${pr.unit_price.toFixed(2)}\nGrand Total (Incl. GST): ${pr.currency} ${pr.grand_total.toFixed(2)}\nExpected Delivery Date: ${expectedDeliveryDate}\nDelivery Warehouse: ${finalLocation}\nPayment Terms: ${vendor.payment_terms}`,
  }).catch(() => {});

  return {
    id: poKey,
    ...poRecord,
  };
}

export async function updatePoLogistics(
  uid: string,
  role: UserRole,
  po: PurchaseOrder,
  input: {
    logistics_stage: number;
    transporter_name: string;
    awb_number: string;
    updated_eta: string;
    eway_bill_number: string;
  },
  emailRules: EmailRule[]
): Promise<void> {
  assertRole(role, ['System Admin']);

  if (po.status === 'Closed') {
    throw new Error(`${po.po_number} is Closed and locked. Logistics cannot be modified.`);
  }
  if (!Number.isInteger(input.logistics_stage) || input.logistics_stage < 1 || input.logistics_stage > 5) {
    throw new Error('Logistics stage must be between 1 and 5.');
  }

  const transporterName = input.transporter_name.trim() || null;
  const awbNumber = input.awb_number.trim() || null;
  const updatedEta = input.updated_eta.trim() || null;
  const ewayBillNumber = input.eway_bill_number.trim() || null;

  if (updatedEta && !/^\d{4}-\d{2}-\d{2}$/.test(updatedEta)) {
    throw new Error('Updated ETA must be in YYYY-MM-DD format.');
  }
  if (ewayBillNumber && !EWAY_BILL_REGEX.test(ewayBillNumber)) {
    throw new Error('GST e-Way Bill Number must be exactly 12 numeric digits.');
  }
  if (
    input.logistics_stage >= 3 &&
    po.currency === 'INR' &&
    po.inr_equivalent_total > DIRECTOR_THRESHOLD_INR &&
    !ewayBillNumber
  ) {
    throw new Error(
      'GST compliance requires a 12-digit e-Way Bill Number for domestic INR dispatches exceeding ₹50,000.'
    );
  }

  const now = new Date().toISOString();
  const path = wsPath(uid, `purchaseOrders/${po.id}`);

  try {
    await update(ref(rtdb, path), {
      logistics_stage: input.logistics_stage,
      transporter_name: transporterName,
      awb_number: awbNumber,
      updated_eta: updatedEta,
      eway_bill_number: ewayBillNumber,
    });
  } catch (err) {
    handleDatabaseError(err, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    uid,
    role,
    action: 'LOGISTICS_UPDATED',
    module: 'Logistics & e-Way Bill',
    documentId: po.po_number,
    details: `Updated ${po.po_number} to stage "${STAGE_NAMES[input.logistics_stage]}"${transporterName ? ` via ${transporterName}` : ''}${awbNumber ? ` (AWB: ${awbNumber})` : ''}${ewayBillNumber ? ` [e-Way Bill: ${ewayBillNumber}]` : ''}.`,
    timestamp: now,
  });

  if (input.logistics_stage >= 3 || ewayBillNumber) {
    await dispatchWorkflowEmail({
      uid,
      role,
      emailRules,
      eventKey: 'LOGISTICS_DISPATCHED',
      documentId: po.po_number,
      defaultRecipient: 'warehouse.receiving@tata-mm.in',
      subject: `[Logistics Update] ${po.po_number} — ${STAGE_NAMES[input.logistics_stage]}${ewayBillNumber ? ` (e-Way ${ewayBillNumber})` : ''}`,
      bodyText: `Inbound Shipment Compliance Update\n\nPurchase Order ${po.po_number} from ${po.vendor_name} (${po.vendor_gstin}) has advanced to "${STAGE_NAMES[input.logistics_stage]}".\n\nMaterial: ${po.mm_code} — ${po.material_name} (${po.quantity} ${po.material_uom})\nTransporter / Carrier: ${transporterName || 'Not specified'}\nAWB / Docket: ${awbNumber || 'Pending'}\n12-Digit GST e-Way Bill: ${ewayBillNumber || 'N/A'}\nUpdated ETA: ${updatedEta || po.expected_delivery_date} at ${po.delivery_location}`,
    }).catch(() => {});
  }
}

export async function closePoWithGrn(
  uid: string,
  role: UserRole,
  po: PurchaseOrder,
  existingPos: PurchaseOrder[],
  input: {
    received_quantity: number;
    vendor_invoice_number: string;
    three_way_match: boolean;
    settlement_notes: string;
  },
  emailRules: EmailRule[]
): Promise<PurchaseOrder> {
  assertRole(role, ['System Admin']);

  if (po.status === 'Closed') {
    throw new Error(`${po.po_number} is already Closed and permanently locked.`);
  }
  if (!Number.isFinite(input.received_quantity) || input.received_quantity <= 0) {
    throw new Error('Physical quantity received must be greater than zero.');
  }

  const vendorInvoiceNumber = input.vendor_invoice_number.trim();
  const settlementNotes = input.settlement_notes.trim();

  if (vendorInvoiceNumber.length < 3) {
    throw new Error('Vendor GST Invoice Number is required for 3-Way Match.');
  }
  if (!input.three_way_match) {
    throw new Error(
      'You must confirm the 3-Way Match checkbox (PO + GRN + Vendor GST Invoice matched) before closing the PO.'
    );
  }
  if (settlementNotes.length < 6) {
    throw new Error(
      'Mandatory final settlement notes (minimum 6 characters) are required for PO closure.'
    );
  }

  const existingGrns = existingPos
    .map((p) => p.grn_number)
    .filter((g): g is string => Boolean(g));
  const grnNumber = nextSequence(existingGrns, 'GRN-2026-');
  const receivedQty = round2(input.received_quantity);
  const now = new Date().toISOString();
  const path = wsPath(uid, `purchaseOrders/${po.id}`);

  try {
    await update(ref(rtdb, path), {
      status: 'Closed',
      logistics_stage: 5,
      grn_number: grnNumber,
      received_quantity: receivedQty,
      vendor_invoice_number: vendorInvoiceNumber,
      three_way_match: 1,
      settlement_notes: settlementNotes,
      closed_by_role: role,
      closed_at: now,
    });
  } catch (err) {
    handleDatabaseError(err, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    uid,
    role,
    action: 'PO_CLOSED_GRN',
    module: 'GRN & Closure',
    documentId: po.po_number,
    details: `Issued ${grnNumber} (${receivedQty}/${po.quantity} ${po.material_uom} received). 3-Way Match verified against invoice ${vendorInvoiceNumber}. PO permanently closed & locked. Notes: ${settlementNotes}`,
    timestamp: now,
  });

  await dispatchWorkflowEmail({
    uid,
    role,
    emailRules,
    eventKey: 'GRN_PO_CLOSED',
    documentId: po.po_number,
    defaultRecipient: po.vendor_email,
    subject: `[TATA MM] ${po.po_number} Closed — ${grnNumber} & 3-Way Match Verified`,
    bodyText: `Dear ${po.vendor_name},\n\nPurchase Order ${po.po_number} has been permanently closed after physical Goods Receipt Note verification and 3-Way Match reconciliation.\n\nGRN Certificate: ${grnNumber}\nMaterial: ${po.mm_code} — ${po.material_name}\nReceived Qty: ${receivedQty} / ${po.quantity} ${po.material_uom}\nVendor GST Invoice: ${vendorInvoiceNumber}\nSettled Total: ${po.currency} ${po.grand_total.toFixed(2)}\nSettlement & QC Notes: ${settlementNotes}\n\nAccounts Payable has been copied to schedule disbursement per ${po.vendor_payment_terms} terms.`,
  }).catch(() => {});

  return {
    ...po,
    status: 'Closed',
    logistics_stage: 5,
    grn_number: grnNumber,
    received_quantity: receivedQty,
    vendor_invoice_number: vendorInvoiceNumber,
    three_way_match: 1,
    settlement_notes: settlementNotes,
    closed_by_role: role,
    closed_at: now,
  };
}

export async function updateEmailRule(
  uid: string,
  role: UserRole,
  rule: EmailRule,
  enabled: boolean,
  recipientOverrideRaw: string
): Promise<void> {
  assertRole(role, ['System Admin']);
  const recipientOverride = recipientOverrideRaw.trim();
  if (recipientOverride && !EMAIL_REGEX.test(recipientOverride)) {
    throw new Error('Please provide a valid recipient email address.');
  }

  const now = new Date().toISOString();
  const path = wsPath(uid, `emailRules/${rule.event_key}`);

  try {
    await update(ref(rtdb, path), {
      enabled: enabled ? 1 : 0,
      recipient_override: recipientOverride || null,
      updated_at: now,
      updated_by: role,
    });
  } catch (err) {
    handleDatabaseError(err, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    uid,
    role,
    action: 'EMAIL_RULE_UPDATED',
    module: 'Automated Emails',
    documentId: rule.event_key,
    details: `Updated rule "${rule.label}" (${enabled ? 'Enabled' : 'Paused'}${recipientOverride ? `, Recipient/CC: ${recipientOverride}` : ''}).`,
    timestamp: now,
  });
}

export async function sendDocumentEmail(
  uid: string,
  role: UserRole,
  docType: 'PO' | 'PR',
  target: PurchaseOrder | PurchaseRequisition,
  recipientEmailRaw: string,
  customNoteRaw: string,
  emailRules: EmailRule[]
): Promise<EmailNotification> {
  const recipientEmail = recipientEmailRaw.trim();
  const customNote = customNoteRaw.trim();
  if (!EMAIL_REGEX.test(recipientEmail)) {
    throw new Error('Please enter a valid recipient email address.');
  }

  if (docType === 'PO') {
    const po = target as PurchaseOrder;
    const dispatched = await dispatchWorkflowEmail({
      uid,
      role,
      emailRules,
      eventKey: 'PO_ISSUED_VENDOR',
      documentId: po.po_number,
      defaultRecipient: recipientEmail,
      subject: `[Official PO Copy] ${po.po_number} — ${po.mm_code} (${po.currency} ${po.grand_total.toFixed(2)})`,
      bodyText: `Purchase Order Dispatch Copy\n\nPO Number: ${po.po_number} (Status: ${po.status})\nVendor: ${po.vendor_name} (GSTIN: ${po.vendor_gstin})\nMaterial: ${po.mm_code} — ${po.material_name}\nHSN: ${po.hsn_code} | Qty: ${po.quantity} ${po.material_uom}\nGrand Total (Incl. ${po.gst_rate}% GST): ${po.currency} ${po.grand_total.toFixed(2)}\nDelivery Warehouse: ${po.delivery_location} | ETA: ${po.updated_eta || po.expected_delivery_date}${po.eway_bill_number ? `\ne-Way Bill: ${po.eway_bill_number}` : ''}${customNote ? `\n\nNote from ${role}: ${customNote}` : ''}`,
      ignoreRuleToggle: true,
    });
    if (!dispatched) throw new Error('Unable to dispatch email.');
    return dispatched;
  }

  const pr = target as PurchaseRequisition;
  const dispatched = await dispatchWorkflowEmail({
    uid,
    role,
    emailRules,
    eventKey:
      pr.status === 'Pending Director Approval'
        ? 'PR_ESCALATED_DIRECTOR'
        : 'PR_DECISION',
    documentId: pr.pr_number,
    defaultRecipient: recipientEmail,
    subject: `[Requisition Notice] ${pr.pr_number} — ${pr.status} (${pr.currency} ${pr.grand_total.toFixed(2)})`,
    bodyText: `Purchase Requisition Notification\n\nPR Number: ${pr.pr_number} (Status: ${pr.status})\nDepartment: ${pr.department}\nMaterial: ${pr.mm_code} — ${pr.material_name}\nQuantity: ${pr.quantity} ${pr.material_uom} (HSN ${pr.hsn_code})\nGrand Total: ${pr.currency} ${pr.grand_total.toFixed(2)} (INR Equiv.: ₹${pr.inr_equivalent_total.toFixed(2)})\nJustification: ${pr.justification}${customNote ? `\n\nNote from ${role}: ${customNote}` : ''}`,
    ignoreRuleToggle: true,
  });
  if (!dispatched) throw new Error('Unable to dispatch email.');
  return dispatched;
}

export async function resendEmailNotification(
  uid: string,
  role: UserRole,
  existing: EmailNotification
): Promise<EmailNotification> {
  assertRole(role, ['System Admin']);

  const delivery = await relaySmtpEmail({
    to: existing.recipient_email,
    cc: existing.cc_email,
    subject: existing.subject,
    documentId: existing.document_id,
    bodyText: existing.body_text,
  });

  const now = new Date().toISOString();
  const path = wsPath(uid, 'emailNotifications');
  const itemRef = push(ref(rtdb, path));

  try {
    await set(itemRef, {
      ownerId: uid,
      event_key: existing.event_key,
      document_id: existing.document_id,
      recipient_email: existing.recipient_email,
      cc_email: existing.cc_email,
      subject: existing.subject,
      body_text: existing.body_text,
      delivery_status: delivery.status,
      provider_message_id: delivery.messageId,
      error_message: delivery.errorMessage,
      triggered_by_role: role,
      created_at: now,
    });
  } catch (err) {
    handleDatabaseError(err, OperationType.CREATE, `${path}/${itemRef.key}`);
  }

  await appendAuditLog({
    uid,
    role,
    action: 'EMAIL_RESENT',
    module: 'Automated Emails',
    documentId: existing.document_id,
    details: `[${delivery.status}] Resent "${existing.subject}" to ${existing.recipient_email}.`,
    timestamp: now,
  });

  return {
    id: itemRef.key || String(Date.now()),
    event_key: existing.event_key,
    document_id: existing.document_id,
    recipient_email: existing.recipient_email,
    cc_email: existing.cc_email,
    subject: existing.subject,
    body_text: existing.body_text,
    delivery_status: delivery.status,
    provider_message_id: delivery.messageId,
    error_message: delivery.errorMessage,
    triggered_by_role: role,
    created_at: now,
  };
}

// ---------------------------------------------------------------------------
// Admin-Only Email Access Control
// ---------------------------------------------------------------------------

export function encodeEmailKey(email: string): string {
  return email.trim().toLowerCase().replace(/\./g, ',');
}

export function isPrimaryAdminEmail(email?: string | null): boolean {
  return Boolean(email && email.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL.toLowerCase());
}

function isPermissionDeniedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return lower.includes('permission_denied') || lower.includes('permission denied');
}

function normalizeEmailGrant(
  raw: Partial<EmailAccessGrant> & { id: string }
): EmailAccessGrant {
  const normalizedEmail = (raw.email ?? '').trim().toLowerCase();
  const isOwner = isPrimaryAdminEmail(normalizedEmail);
  const rolesRaw = Array.isArray(raw.allowed_roles) ? raw.allowed_roles : [];
  const validRoles = rolesRaw.filter((r): r is UserRole =>
    (ROLES as readonly string[]).includes(r)
  );
  const allowedRoles: UserRole[] = isOwner
    ? [...ROLES]
    : validRoles.length > 0
      ? validRoles
      : ['Employee'];

  return {
    id: raw.id,
    email: normalizedEmail,
    display_name: raw.display_name ?? (isOwner ? 'Primary System Owner' : ''),
    allowed_roles: allowedRoles,
    is_admin: isOwner || allowedRoles.includes('System Admin'),
    active: isOwner ? true : raw.active !== false,
    notes: raw.notes ?? (isOwner ? 'Primary owner account (always authorized)' : ''),
    granted_by: raw.granted_by ?? PRIMARY_ADMIN_EMAIL,
    created_at: raw.created_at ?? '',
    updated_at: raw.updated_at ?? raw.created_at ?? '',
    is_primary_owner: isOwner,
  };
}

function buildOwnerGrant(nowIso: string): EmailAccessGrant {
  return {
    id: encodeEmailKey(PRIMARY_ADMIN_EMAIL),
    email: PRIMARY_ADMIN_EMAIL,
    display_name: 'Primary System Owner',
    allowed_roles: [...ROLES],
    is_admin: true,
    active: true,
    notes: 'Primary owner account (protected)',
    granted_by: PRIMARY_ADMIN_EMAIL,
    created_at: nowIso,
    updated_at: nowIso,
    is_primary_owner: true,
  };
}

async function loadAccessControlForWorkspace(
  user: User,
  workspace: Record<string, unknown> | null
): Promise<AccessControlState> {
  const nowIso = new Date().toISOString();
  const ownerKey = encodeEmailKey(PRIMARY_ADMIN_EMAIL);

  // Try global /accessControl child paths directly so RTDB child-node rules authorize cleanly
  try {
    const [policySnap, allowedSnap] = await Promise.all([
      get(ref(rtdb, 'accessControl/policyMode')),
      get(ref(rtdb, 'accessControl/allowedEmails')),
    ]);

    const policyMode: AccessPolicyMode =
      policySnap.exists() && policySnap.val() === 'admin_only'
        ? 'admin_only'
        : 'allowlist_all';
    const rawMap = (allowedSnap.exists()
      ? (allowedSnap.val() as Record<string, unknown>)
      : {}) as Record<string, unknown>;
    const grants = mapEntries<Partial<EmailAccessGrant>>(rawMap).map(normalizeEmailGrant);

    // Seed policyMode if not set yet
    if (!policySnap.exists() && isPrimaryAdminEmail(user.email)) {
      await set(ref(rtdb, 'accessControl/policyMode'), policyMode).catch(() => {});
    }

    // Seed primary owner entry if missing
    if (!grants.some((g) => g.email === PRIMARY_ADMIN_EMAIL)) {
      const ownerGrant = buildOwnerGrant(nowIso);
      grants.unshift(ownerGrant);
      if (isPrimaryAdminEmail(user.email)) {
        await set(ref(rtdb, `accessControl/allowedEmails/${ownerKey}`), {
          email: ownerGrant.email,
          display_name: user.displayName || ownerGrant.display_name,
          allowed_roles: ownerGrant.allowed_roles,
          is_admin: true,
          active: true,
          notes: ownerGrant.notes,
          granted_by: PRIMARY_ADMIN_EMAIL,
          created_at: nowIso,
          updated_at: nowIso,
        }).catch(() => {});
      }
    }

    // Migrate any entries previously added while in workspace fallback mode
    const rawWsFallback = (workspace?.accessControl as
      | { allowedEmails?: Record<string, unknown> }
      | undefined)?.allowedEmails;
    if (rawWsFallback && isPrimaryAdminEmail(user.email)) {
      const fallbackGrants = mapEntries<Partial<EmailAccessGrant>>(rawWsFallback).map(
        normalizeEmailGrant
      );
      for (const fg of fallbackGrants) {
        if (!fg.email || grants.some((g) => g.email === fg.email)) continue;
        grants.push(fg);
        await set(ref(rtdb, `accessControl/allowedEmails/${fg.id}`), {
          email: fg.email,
          display_name: fg.display_name,
          allowed_roles: fg.allowed_roles,
          is_admin: fg.is_admin,
          active: fg.active,
          notes: fg.notes,
          granted_by: fg.granted_by,
          created_at: fg.created_at || nowIso,
          updated_at: fg.updated_at || nowIso,
        }).catch(() => {});
      }
    }

    grants.sort((a, b) => {
      if (a.is_primary_owner && !b.is_primary_owner) return -1;
      if (!a.is_primary_owner && b.is_primary_owner) return 1;
      return b.updated_at.localeCompare(a.updated_at);
    });

    return {
      policyMode,
      grants,
      storageScope: 'global',
    };
  } catch (err) {
    if (!isPermissionDeniedError(err)) {
      console.warn('Global accessControl read error, using workspace fallback:', err);
    }
  }

  // Fallback to per-workspace storage if /accessControl rules are not published yet
  const rawWsAc = ((workspace?.accessControl ?? {}) as {
    policyMode?: AccessPolicyMode;
    allowedEmails?: Record<string, unknown>;
  });
  const policyMode: AccessPolicyMode =
    rawWsAc.policyMode === 'admin_only' ? 'admin_only' : 'allowlist_all';
  const grants = mapEntries<Partial<EmailAccessGrant>>(rawWsAc.allowedEmails).map(
    normalizeEmailGrant
  );

  if (!grants.some((g) => g.email === PRIMARY_ADMIN_EMAIL)) {
    grants.unshift(buildOwnerGrant(nowIso));
  }

  grants.sort((a, b) => {
    if (a.is_primary_owner && !b.is_primary_owner) return -1;
    if (!a.is_primary_owner && b.is_primary_owner) return 1;
    return b.updated_at.localeCompare(a.updated_at);
  });

  return {
    policyMode,
    grants,
    storageScope: 'workspace_fallback',
  };
}

export interface AccessVerificationResult {
  authorized: boolean;
  reason?: 'not_whitelisted' | 'revoked' | 'role_not_permitted' | 'admin_not_permitted';
  allowedRoles: UserRole[];
  isAdminEmail: boolean;
  policyMode: AccessPolicyMode;
}

export async function verifyUserEmailAccess(
  user: User,
  requestedRole: UserRole
): Promise<AccessVerificationResult> {
  const email = (user.email ?? '').trim().toLowerCase();

  if (isPrimaryAdminEmail(email)) {
    return {
      authorized: true,
      allowedRoles: [...ROLES],
      isAdminEmail: true,
      policyMode: 'allowlist_all',
    };
  }

  if (!email) {
    return {
      authorized: false,
      reason: 'not_whitelisted',
      allowedRoles: [],
      isAdminEmail: false,
      policyMode: 'allowlist_all',
    };
  }

  const emailKey = encodeEmailKey(email);

  try {
    const [policySnap, grantSnap] = await Promise.all([
      get(ref(rtdb, 'accessControl/policyMode')),
      get(ref(rtdb, `accessControl/allowedEmails/${emailKey}`)),
    ]);

    const policyMode: AccessPolicyMode =
      policySnap.exists() && policySnap.val() === 'admin_only'
        ? 'admin_only'
        : 'allowlist_all';

    const grant = grantSnap.exists()
      ? normalizeEmailGrant({
          id: emailKey,
          ...(grantSnap.val() as Partial<EmailAccessGrant>),
        })
      : null;

    if (policyMode === 'allowlist_all') {
      if (!grant) {
        return {
          authorized: false,
          reason: 'not_whitelisted',
          allowedRoles: [],
          isAdminEmail: false,
          policyMode,
        };
      }
      if (!grant.active) {
        return {
          authorized: false,
          reason: 'revoked',
          allowedRoles: [],
          isAdminEmail: false,
          policyMode,
        };
      }
      if (!grant.allowed_roles.includes(requestedRole)) {
        return {
          authorized: false,
          reason: 'role_not_permitted',
          allowedRoles: grant.allowed_roles,
          isAdminEmail: grant.is_admin,
          policyMode,
        };
      }
      return {
        authorized: true,
        allowedRoles: grant.allowed_roles,
        isAdminEmail: grant.is_admin,
        policyMode,
      };
    }

    // policyMode === 'admin_only': only System Admin requires an explicit active admin grant
    const standardRoles: UserRole[] = ['Employee', 'Department Manager', 'Director'];
    const isActiveAdmin = Boolean(grant && grant.active && grant.is_admin);
    if (requestedRole === 'System Admin' && !isActiveAdmin) {
      return {
        authorized: false,
        reason: 'admin_not_permitted',
        allowedRoles: standardRoles,
        isAdminEmail: false,
        policyMode,
      };
    }

    return {
      authorized: true,
      allowedRoles: isActiveAdmin ? [...ROLES] : standardRoles,
      isAdminEmail: isActiveAdmin,
      policyMode,
    };
  } catch (err) {
    // If global /accessControl rules haven't been published yet, still block System Admin for non-owners
    if (isPermissionDeniedError(err)) {
      if (requestedRole === 'System Admin') {
        return {
          authorized: false,
          reason: 'admin_not_permitted',
          allowedRoles: ['Employee', 'Department Manager', 'Director'],
          isAdminEmail: false,
          policyMode: 'admin_only',
        };
      }
      return {
        authorized: true,
        allowedRoles: ['Employee', 'Department Manager', 'Director'],
        isAdminEmail: false,
        policyMode: 'admin_only',
      };
    }
    throw err;
  }
}

function getAccessBasePath(
  uid: string,
  storageScope: 'global' | 'workspace_fallback'
): string {
  return storageScope === 'global'
    ? 'accessControl'
    : wsPath(uid, 'accessControl');
}

export async function upsertEmailAccessGrant(
  uid: string,
  role: UserRole,
  adminEmail: string,
  input: {
    email: string;
    display_name: string;
    allowed_roles: UserRole[];
    active: boolean;
    notes: string;
  },
  storageScope: 'global' | 'workspace_fallback'
): Promise<EmailAccessGrant> {
  assertRole(role, ['System Admin']);

  const email = input.email.trim().toLowerCase();
  if (!EMAIL_REGEX.test(email)) {
    throw new Error('Please enter a valid email address.');
  }

  const validRoles = Array.from(
    new Set(
      input.allowed_roles.filter((r): r is UserRole =>
        (ROLES as readonly string[]).includes(r)
      )
    )
  );
  if (validRoles.length === 0) {
    throw new Error('Select at least one role for this email address.');
  }

  if (isPrimaryAdminEmail(email) && (!input.active || !validRoles.includes('System Admin'))) {
    throw new Error('Primary owner account must remain Active with System Admin access.');
  }

  const emailKey = encodeEmailKey(email);
  const now = new Date().toISOString();
  const basePath = getAccessBasePath(uid, storageScope);
  const recordPath = `${basePath}/allowedEmails/${emailKey}`;

  let existingCreatedAt = now;
  try {
    const existingSnap = await get(ref(rtdb, recordPath));
    if (existingSnap.exists()) {
      const existingVal = existingSnap.val() as { created_at?: string };
      if (existingVal.created_at) existingCreatedAt = existingVal.created_at;
    }
  } catch {
    // Proceed with current timestamp
  }

  const isAdmin = validRoles.includes('System Admin');
  const payload = {
    email,
    display_name: input.display_name.trim().slice(0, 100),
    allowed_roles: validRoles,
    is_admin: isAdmin,
    active: input.active,
    notes: input.notes.trim().slice(0, 240),
    granted_by: adminEmail.trim().toLowerCase() || PRIMARY_ADMIN_EMAIL,
    created_at: existingCreatedAt,
    updated_at: now,
  };

  try {
    await set(ref(rtdb, recordPath), payload);
  } catch (err) {
    handleDatabaseError(err, OperationType.WRITE, recordPath);
  }

  await appendAuditLog({
    uid,
    role,
    action: existingCreatedAt === now ? 'EMAIL_ACCESS_GRANTED' : 'EMAIL_ACCESS_UPDATED',
    module: 'Access Control',
    documentId: email,
    details: `${existingCreatedAt === now ? 'Granted' : 'Updated'} access for ${email} (${validRoles.join(', ')}) — Status: ${input.active ? 'Active' : 'Suspended'}.`,
    timestamp: now,
  });

  return {
    id: emailKey,
    ...payload,
    is_primary_owner: isPrimaryAdminEmail(email),
  };
}

export async function toggleEmailAccessStatus(
  uid: string,
  role: UserRole,
  grant: EmailAccessGrant,
  nextActive: boolean,
  storageScope: 'global' | 'workspace_fallback'
): Promise<void> {
  assertRole(role, ['System Admin']);

  if (isPrimaryAdminEmail(grant.email) && !nextActive) {
    throw new Error('Primary owner account cannot be suspended.');
  }

  const now = new Date().toISOString();
  const basePath = getAccessBasePath(uid, storageScope);
  const recordPath = `${basePath}/allowedEmails/${grant.id}`;

  try {
    await update(ref(rtdb, recordPath), {
      active: nextActive,
      updated_at: now,
    });
  } catch (err) {
    handleDatabaseError(err, OperationType.UPDATE, recordPath);
  }

  await appendAuditLog({
    uid,
    role,
    action: nextActive ? 'EMAIL_ACCESS_RESTORED' : 'EMAIL_ACCESS_SUSPENDED',
    module: 'Access Control',
    documentId: grant.email,
    details: `${nextActive ? 'Restored' : 'Suspended'} access for ${grant.email} (${grant.allowed_roles.join(', ')}).`,
    timestamp: now,
  });
}

export async function deleteEmailAccessGrant(
  uid: string,
  role: UserRole,
  grant: EmailAccessGrant,
  storageScope: 'global' | 'workspace_fallback'
): Promise<void> {
  assertRole(role, ['System Admin']);

  if (isPrimaryAdminEmail(grant.email)) {
    throw new Error('Primary owner account cannot be removed.');
  }

  const now = new Date().toISOString();
  const basePath = getAccessBasePath(uid, storageScope);
  const recordPath = `${basePath}/allowedEmails/${grant.id}`;

  try {
    await remove(ref(rtdb, recordPath));
  } catch (err) {
    handleDatabaseError(err, OperationType.DELETE, recordPath);
  }

  await appendAuditLog({
    uid,
    role,
    action: 'EMAIL_ACCESS_REVOKED',
    module: 'Access Control',
    documentId: grant.email,
    details: `Permanently removed access grant for ${grant.email} (${grant.allowed_roles.join(', ')}).`,
    timestamp: now,
  });
}

export async function updateAccessPolicyMode(
  uid: string,
  role: UserRole,
  policyMode: AccessPolicyMode,
  storageScope: 'global' | 'workspace_fallback'
): Promise<void> {
  assertRole(role, ['System Admin']);

  const now = new Date().toISOString();
  const basePath = getAccessBasePath(uid, storageScope);
  const policyPath = `${basePath}/policyMode`;

  try {
    await set(ref(rtdb, policyPath), policyMode);
  } catch (err) {
    handleDatabaseError(err, OperationType.UPDATE, policyPath);
  }

  await appendAuditLog({
    uid,
    role,
    action: 'ACCESS_POLICY_UPDATED',
    module: 'Access Control',
    documentId: 'ACCESS-POLICY',
    details:
      policyMode === 'allowlist_all'
        ? 'Enforced Strict Email Allowlist: only approved email addresses can sign in to assigned roles.'
        : 'Switched to Admin-Only Restriction: only approved Admin emails can sign in as System Admin.',
    timestamp: now,
  });
}

// =========================================================================
// SAP S/4HANA / ECC OData Sync Persistence Helpers
// =========================================================================

export async function recordPrSapSync(
  uid: string,
  role: UserRole,
  pr: PurchaseRequisition,
  outcome:
    | { ok: true; sapDocumentNumber: string; syncedAt: string }
    | { ok: false; error: string }
): Promise<void> {
  const path = wsPath(uid, `requisitions/${pr.id}`);
  const now = new Date().toISOString();

  const sapDoc =
    outcome.ok && typeof outcome.sapDocumentNumber === 'string'
      ? outcome.sapDocumentNumber.trim()
      : '';
  const isSuccess = outcome.ok && sapDoc.length > 0;
  const errMsg = !outcome.ok
    ? String(outcome.error || 'SAP PR sync failed.').slice(0, 300)
    : 'SAP did not return a Purchase Requisition document number.';

  const patch = isSuccess
    ? {
        sap_pr_number: sapDoc,
        sap_sync_status: 'Synced',
        sap_synced_at: outcome.ok && outcome.syncedAt ? outcome.syncedAt : now,
        sap_error: null,
      }
    : {
        sap_sync_status: 'Error',
        sap_error: errMsg,
      };

  try {
    await update(ref(rtdb, path), patch);
  } catch (err) {
    handleDatabaseError(err, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    uid,
    role,
    action: isSuccess ? 'SAP_PR_SYNCED' : 'SAP_PR_SYNC_FAILED',
    module: 'SAP Integration',
    documentId: pr.pr_number,
    details: isSuccess
      ? `Synced ${pr.pr_number} to SAP S/4HANA as SAP Purchase Requisition ${sapDoc} (Plant ${pr.plant_code || '—'}, Storage ${pr.storage_location || '—'}).`
      : `SAP PR sync failed for ${pr.pr_number}: ${errMsg}`,
    timestamp: now,
  });
}

export async function recordPoSapSync(
  uid: string,
  role: UserRole,
  po: PurchaseOrder,
  outcome:
    | { ok: true; sapDocumentNumber: string; syncedAt: string }
    | { ok: false; error: string }
): Promise<void> {
  const path = wsPath(uid, `purchaseOrders/${po.id}`);
  const now = new Date().toISOString();

  const sapDoc =
    outcome.ok && typeof outcome.sapDocumentNumber === 'string'
      ? outcome.sapDocumentNumber.trim()
      : '';
  const isSuccess = outcome.ok && sapDoc.length > 0;
  const errMsg = !outcome.ok
    ? String(outcome.error || 'SAP PO sync failed.').slice(0, 300)
    : 'SAP did not return a Purchase Order document number.';

  const patch = isSuccess
    ? {
        sap_po_number: sapDoc,
        sap_sync_status: 'Synced',
        sap_synced_at: outcome.ok && outcome.syncedAt ? outcome.syncedAt : now,
        sap_error: null,
      }
    : {
        sap_sync_status: 'Error',
        sap_error: errMsg,
      };

  try {
    await update(ref(rtdb, path), patch);
  } catch (err) {
    handleDatabaseError(err, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    uid,
    role,
    action: isSuccess ? 'SAP_PO_SYNCED' : 'SAP_PO_SYNC_FAILED',
    module: 'SAP Integration',
    documentId: po.po_number,
    details: isSuccess
      ? `Synced ${po.po_number} to SAP S/4HANA as SAP Purchase Order ${sapDoc} (Vendor ${po.vendor_code}).`
      : `SAP PO sync failed for ${po.po_number}: ${errMsg}`,
    timestamp: now,
  });
}

export async function recordGrnSapSync(
  uid: string,
  role: UserRole,
  po: PurchaseOrder,
  outcome:
    | { ok: true; sapDocumentNumber: string; syncedAt: string }
    | { ok: false; error: string }
): Promise<void> {
  const path = wsPath(uid, `purchaseOrders/${po.id}`);
  const now = new Date().toISOString();

  const sapDoc =
    outcome.ok && typeof outcome.sapDocumentNumber === 'string'
      ? outcome.sapDocumentNumber.trim()
      : '';
  const isSuccess = outcome.ok && sapDoc.length > 0;
  const errMsg = !outcome.ok
    ? String(outcome.error || 'SAP GRN posting failed.').slice(0, 300)
    : 'SAP did not return a Material Document number.';

  const patch = isSuccess
    ? {
        sap_grn_number: sapDoc,
        sap_synced_at: outcome.ok && outcome.syncedAt ? outcome.syncedAt : now,
        sap_error: null,
      }
    : {
        sap_error: errMsg,
      };

  try {
    await update(ref(rtdb, path), patch);
  } catch (err) {
    handleDatabaseError(err, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    uid,
    role,
    action: isSuccess ? 'SAP_GRN_POSTED' : 'SAP_GRN_POST_FAILED',
    module: 'SAP Integration',
    documentId: po.grn_number || po.po_number,
    details: isSuccess
      ? `Posted Goods Receipt ${po.grn_number || po.po_number} (Movement 101) to SAP as Material Document ${sapDoc}.`
      : `SAP GRN posting failed for ${po.grn_number || po.po_number}: ${errMsg}`,
    timestamp: now,
  });
}

export async function importSapMaterials(
  uid: string,
  role: UserRole,
  existingMaterials: Material[],
  pulled: Array<{
    mm_code: string;
    name: string;
    uom: string;
    product_type: string;
    storage_location: string;
  }>
): Promise<{ importedCount: number; skippedCount: number }> {
  assertRole(role, ['System Admin', 'Department Manager']);

  const existingCodes = new Set(existingMaterials.map((m) => m.mm_code.toUpperCase()));
  const now = new Date().toISOString();
  const basePath = wsPath(uid, 'materials');

  let importedCount = 0;
  let skippedCount = 0;

  for (const item of pulled) {
    const code = item.mm_code.trim().toUpperCase();
    if (!code || existingCodes.has(code)) {
      skippedCount += 1;
      continue;
    }

    const uomNormalized = (UOM_OPTIONS as readonly string[]).includes(item.uom)
      ? (item.uom as UnitOfMeasure)
      : 'PCS';

    const category: MaterialCategory =
      item.product_type === 'VERP'
        ? 'Packaging'
        : item.product_type === 'ERSA'
          ? 'MRO'
          : item.product_type === 'HAWA'
            ? 'IT Hardware'
            : 'Raw Material';

    const itemRef = push(ref(rtdb, basePath));
    const record = {
      ownerId: uid,
      mm_code: code,
      name: item.name.trim() || code,
      category,
      uom: uomNormalized,
      hsn_code: '84715000',
      gst_rate: 18,
      standard_price_inr: 1000,
      storage_location: item.storage_location || 'WH-PUN-RAW1',
      created_at: now,
    };

    try {
      await set(itemRef, record);
    } catch (err) {
      handleDatabaseError(err, OperationType.CREATE, `${basePath}/${itemRef.key}`);
    }

    existingCodes.add(code);
    importedCount += 1;
  }

  if (importedCount > 0) {
    await appendAuditLog({
      uid,
      role,
      action: 'SAP_MATERIALS_IMPORTED',
      module: 'SAP Integration',
      documentId: 'API_PRODUCT_SRV',
      details: `Imported ${importedCount} material master records from SAP S/4HANA (${skippedCount} existing skipped).`,
      timestamp: now,
    });
  }

  return { importedCount, skippedCount };
}

export async function recordSapDiagnosticAudit(
  uid: string,
  role: UserRole,
  result: {
    probeId: string;
    method: string;
    httpStatus: number;
    latencyMs: number;
    environmentType: string;
    diagnosis: string;
  }
): Promise<void> {
  const now = new Date().toISOString();
  await appendAuditLog({
    uid,
    role,
    action: result.httpStatus >= 200 && result.httpStatus < 300 ? 'SAP_DIAGNOSTIC_OK' : 'SAP_DIAGNOSTIC_HTTP_ERR',
    module: 'SAP Integration',
    documentId: `${result.method}-${result.probeId.toUpperCase()}`,
    details: `[${result.environmentType}] HTTP ${result.httpStatus} in ${result.latencyMs}ms — ${result.diagnosis}`,
    timestamp: now,
  });
}

