export const ROLES = [
  'Employee',
  'Department Manager',
  'Director',
  'System Admin',
] as const;

export type UserRole = (typeof ROLES)[number];

export const MATERIAL_CATEGORIES = [
  'Raw Material',
  'IT Hardware',
  'Office Supplies',
  'MRO',
  'Packaging',
] as const;

export type MaterialCategory = (typeof MATERIAL_CATEGORIES)[number];

export const CATEGORY_CODE_MAP: Record<MaterialCategory, string> = {
  'Raw Material': 'RAW',
  'IT Hardware': 'IT',
  'Office Supplies': 'OFF',
  MRO: 'MRO',
  Packaging: 'PKG',
};

export const UOM_OPTIONS = ['PCS', 'KG', 'LTR', 'MTR', 'BOX'] as const;
export type UnitOfMeasure = (typeof UOM_OPTIONS)[number];

export const GST_SLABS = [0, 5, 12, 18, 28] as const;
export type GstSlab = (typeof GST_SLABS)[number];

export const PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'] as const;
export type TicketPriority = (typeof PRIORITIES)[number];

export const CURRENCIES = ['INR', 'USD'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const PAYMENT_TERMS_OPTIONS = [
  'Net 15',
  'Net 30',
  'Net 45',
  'Net 60',
  'Advance / LC',
] as const;

export const DEPARTMENTS = [
  'Manufacturing Operations',
  'IT Infrastructure',
  'Plant Maintenance (MRO)',
  'Warehouse & Dispatch',
  'Corporate Administration',
  'R&D Engineering',
] as const;

export const PLANT_CODES = [
  'PLT-PUN-01',
  'PLT-BLR-01',
  'PLT-CHN-01',
  'PLT-JAM-01',
  'PLT-MUM-01',
] as const;

export const LOGISTICS_MILESTONES = [
  { stage: 1, label: 'PO Issued to Vendor', shortLabel: 'PO Issued' },
  { stage: 2, label: 'Order Acknowledged', shortLabel: 'Acknowledged' },
  { stage: 3, label: 'Dispatched / In Transit', shortLabel: 'In Transit' },
  { stage: 4, label: 'Arrived at Warehouse Gate', shortLabel: 'At Gate' },
  { stage: 5, label: 'GRN Verified', shortLabel: 'GRN Verified' },
] as const;

export const DIRECTOR_THRESHOLD_INR = 50000;
export const PRIMARY_ADMIN_EMAIL = 'rakshithmr357@gmail.com';

export type ModuleKey =
  | 'dashboard'
  | 'tickets'
  | 'materials'
  | 'requisitions'
  | 'purchase-orders'
  | 'logistics'
  | 'grn'
  | 'emails'
  | 'compliance'
  | 'sap-integration'
  | 'access-control';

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

export interface PulledSapMaterial {
  mm_code: string;
  name: string;
  uom: string;
  product_type: string;
  storage_location: string;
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

export type AccessPolicyMode = 'allowlist_all' | 'admin_only';

export interface EmailAccessGrant {
  id: string;
  email: string;
  display_name: string;
  allowed_roles: UserRole[];
  is_admin: boolean;
  active: boolean;
  notes: string;
  granted_by: string;
  created_at: string;
  updated_at: string;
  is_primary_owner?: boolean;
}

export interface AccessControlState {
  policyMode: AccessPolicyMode;
  grants: EmailAccessGrant[];
  storageScope: 'global' | 'workspace_fallback';
}

export type EmailEventKey =
  | 'PR_PENDING_MANAGER'
  | 'PR_ESCALATED_DIRECTOR'
  | 'PR_DECISION'
  | 'PO_ISSUED_VENDOR'
  | 'LOGISTICS_DISPATCHED'
  | 'GRN_PO_CLOSED';

export interface EmailRule {
  id?: string;
  event_key: EmailEventKey;
  label: string;
  description: string;
  enabled: number;
  recipient_override: string | null;
  updated_at: string;
  updated_by: string;
}

export interface EmailNotification {
  id: string;
  event_key: EmailEventKey;
  document_id: string;
  recipient_email: string;
  cc_email: string | null;
  subject: string;
  body_text: string;
  delivery_status: 'Sent via SMTP' | 'Logged (SMTP Preview)' | 'Failed';
  provider_message_id: string | null;
  error_message: string | null;
  triggered_by_role: string;
  created_at: string;
}

export interface SmtpStatus {
  configured: boolean;
  host: string | null;
  from: string;
}

export interface ErpSettings {
  fxRateUsdInr: number;
  approvalThresholdInr: number;
  updatedAt: string;
  updatedBy: string;
}

export interface Vendor {
  id: string;
  vendor_code: string;
  name: string;
  gstin: string;
  email: string;
  payment_terms: string;
  currency: Currency;
  location: string;
  created_at: string;
}

export interface Material {
  id: string;
  mm_code: string;
  name: string;
  category: MaterialCategory;
  uom: UnitOfMeasure;
  hsn_code: string;
  gst_rate: number;
  standard_price_inr: number;
  storage_location: string;
  created_at: string;
}

export interface Ticket {
  id: string;
  ticket_number: string;
  subject: string;
  department: string;
  material_id: string;
  mm_code: string;
  material_name: string;
  material_uom: string;
  hsn_code: string;
  gst_rate: number;
  quantity: number;
  priority: TicketPriority;
  currency: Currency;
  estimated_unit_price: number;
  justification: string;
  status: 'Open' | 'Converted to PR' | 'Closed';
  linked_pr_number: string | null;
  created_by_role: string;
  created_at: string;
}

export interface PurchaseRequisition {
  id: string;
  pr_number: string;
  ticket_id: string | null;
  ticket_number: string | null;
  department: string;
  material_id: string;
  mm_code: string;
  material_name: string;
  material_uom: string;
  hsn_code: string;
  storage_location: string;
  plant_code: string;
  delivery_date: string;
  quantity: number;
  currency: Currency;
  unit_price: number;
  subtotal: number;
  gst_rate: number;
  gst_amount: number;
  grand_total: number;
  fx_rate_used: number;
  inr_equivalent_total: number;
  requires_director_approval: number;
  justification: string;
  status:
    | 'Pending Manager Approval'
    | 'Pending Director Approval'
    | 'Approved'
    | 'Rejected';
  manager_comment: string | null;
  manager_reviewed_at: string | null;
  director_comment: string | null;
  director_reviewed_at: string | null;
  is_locked: number;
  converted_po_number: string | null;
  sap_pr_number?: string | null;
  sap_sync_status?: 'Not Synced' | 'Synced' | 'Error';
  sap_synced_at?: string | null;
  sap_error?: string | null;
  created_by_role: string;
  created_at: string;
}

export interface PurchaseOrder {
  id: string;
  po_number: string;
  pr_id: string;
  pr_number: string;
  vendor_id: string;
  vendor_code: string;
  vendor_name: string;
  vendor_gstin: string;
  vendor_email: string;
  vendor_payment_terms: string;
  vendor_location: string;
  material_id: string;
  mm_code: string;
  material_name: string;
  material_uom: string;
  hsn_code: string;
  quantity: number;
  currency: Currency;
  unit_price: number;
  subtotal: number;
  gst_rate: number;
  gst_amount: number;
  grand_total: number;
  fx_rate_used: number;
  inr_equivalent_total: number;
  expected_delivery_date: string;
  delivery_location: string;
  status: 'Open' | 'Closed';
  logistics_stage: number;
  transporter_name: string | null;
  awb_number: string | null;
  updated_eta: string | null;
  eway_bill_number: string | null;
  grn_number: string | null;
  received_quantity: number | null;
  vendor_invoice_number: string | null;
  three_way_match: number;
  settlement_notes: string | null;
  closed_by_role: string | null;
  closed_at: string | null;
  sap_po_number?: string | null;
  sap_grn_number?: string | null;
  sap_sync_status?: 'Not Synced' | 'Synced' | 'Error';
  sap_synced_at?: string | null;
  sap_error?: string | null;
  created_by_role: string;
  created_at: string;
}

export interface AuditLog {
  id: string;
  timestamp: string;
  role: string;
  action: string;
  module: string;
  document_id: string;
  details: string;
}

export interface DashboardSummary {
  kpis: {
    openTickets: number;
    pendingManagerPrs: number;
    pendingDirectorPrs: number;
    activeOpenPos: number;
    closedPos: number;
    openPoValueInr: number;
    pendingDirectorValueInr: number;
    emailsDispatched: number;
  };
  settings: ErpSettings;
  activePos: PurchaseOrder[];
  recentAuditLogs: AuditLog[];
}

export interface BootstrapPayload {
  settings: ErpSettings;
  materials: Material[];
  vendors: Vendor[];
  tickets: Ticket[];
  requisitions: PurchaseRequisition[];
  purchaseOrders: PurchaseOrder[];
  auditLogs: AuditLog[];
  emailRules: EmailRule[];
  emailNotifications: EmailNotification[];
  smtpStatus: SmtpStatus;
  kpis: DashboardSummary['kpis'];
  accessControl: AccessControlState;
}
