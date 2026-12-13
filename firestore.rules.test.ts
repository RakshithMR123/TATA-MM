/**
 * TATA MM Firestore Security Rules Test Specification (Dirty Dozen Adversarial Suite)
 * Designed for execution against the Firebase Local Emulator Suite (@firebase/rules-unit-testing).
 */

export interface SecurityTestCase {
  id: string;
  title: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'ALLOW' | 'DENY';
  invariant: string;
}

export const DIRTY_DOZEN_SECURITY_TESTS: SecurityTestCase[] = [
  {
    id: 'SEC-01',
    title: 'Deny cross-tenant list on vendors containing supplier emails and GSTINs',
    collection: 'vendors',
    operation: 'list',
    expected: 'DENY',
    invariant: 'resource.data.ownerId == request.auth.uid || isAdmin()',
  },
  {
    id: 'SEC-02',
    title: 'Deny privilege escalation via role="admin" on /users/{uid} create or update',
    collection: 'users',
    operation: 'create',
    expected: 'DENY',
    invariant: 'Self-registration forces role == "user"; role excluded from self-update affectedKeys',
  },
  {
    id: 'SEC-03',
    title: 'Deny unverified email token spoofing bootstrapped admin email',
    collection: 'admins',
    operation: 'get',
    expected: 'DENY',
    invariant: 'isAdmin() requires request.auth.token.email_verified == true',
  },
  {
    id: 'SEC-04',
    title: 'Deny Tier 1 shortcutting high-value PR (> ₹50,000) directly to Approved',
    collection: 'requisitions',
    operation: 'update',
    expected: 'DENY',
    invariant: 'inr_equivalent_total > 50000 MUST transition Pending Manager Approval -> Pending Director Approval',
  },
  {
    id: 'SEC-05',
    title: 'Deny creating a PR directly in Approved state',
    collection: 'requisitions',
    operation: 'create',
    expected: 'DENY',
    invariant: 'Create forces status == "Pending Manager Approval" && is_locked == 0',
  },
  {
    id: 'SEC-06',
    title: 'Deny modifying amount or status on a locked Rejected PR',
    collection: 'requisitions',
    operation: 'update',
    expected: 'DENY',
    invariant: 'Terminal Rejected PRs cannot transition or alter financial fields',
  },
  {
    id: 'SEC-07',
    title: 'Deny advancing domestic INR > ₹50,000 PO to stage >= 3 without 12-digit e-Way Bill',
    collection: 'purchaseOrders',
    operation: 'update',
    expected: 'DENY',
    invariant: 'Domestic INR > 50,000 dispatch requires eway_bill_number matching ^[0-9]{12}$',
  },
  {
    id: 'SEC-08',
    title: 'Deny mutating or reopening a permanently Closed PO',
    collection: 'purchaseOrders',
    operation: 'update',
    expected: 'DENY',
    invariant: 'resource.data.status == "Open" required for any PO update',
  },
  {
    id: 'SEC-09',
    title: 'Deny closing a PO without 3-Way Match confirmation (three_way_match == 1)',
    collection: 'purchaseOrders',
    operation: 'update',
    expected: 'DENY',
    invariant: 'PO closure requires three_way_match == 1, logistics_stage == 5, and valid GRN number',
  },
  {
    id: 'SEC-10',
    title: 'Deny update or delete on immutable compliance auditLogs',
    collection: 'auditLogs',
    operation: 'delete',
    expected: 'DENY',
    invariant: 'auditLogs enforces allow update: if false; allow delete: if false;',
  },
  {
    id: 'SEC-11',
    title: 'Deny Material with invalid HSN code or Vendor with malformed GSTIN',
    collection: 'materials',
    operation: 'create',
    expected: 'DENY',
    invariant: 'Strict regex validation on hsn_code (8 digits) and gstin (15-char GSTIN or URP-EXPORT)',
  },
  {
    id: 'SEC-12',
    title: 'Deny unknown shadow fields or forged createdAt timestamps',
    collection: 'tickets',
    operation: 'create',
    expected: 'DENY',
    invariant: 'Strict keys().hasAll() && keys().hasOnly() + createdAt == request.time',
  },
];
