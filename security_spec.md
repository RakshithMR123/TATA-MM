# TATA MM ERP — Firestore Security Specification

## 1. Core Security Invariants
1. **Default Deny**: All unmatched paths are explicitly denied (`allow read, write: if false;`).
2. **Strict Tenant / Owner Isolation (Zero PII Leakage)**: Every ERP document (`erpSettings`, `materials`, `vendors`, `tickets`, `requisitions`, `purchaseOrders`, `auditLogs`, `emailRules`, `emailNotifications`) stores an immutable `ownerId` equal to `request.auth.uid`. Both `get` and `list` operations strictly require `isSignedIn() && (resource.data.ownerId == request.auth.uid || isAdmin())`. No blanket `allow list: if isSignedIn();` exists anywhere.
3. **Admin Verification**: `isAdmin()` checks `isVerified()` AND either `request.auth.token.email == "rakshithmr357@gmail.com"` or `exists(/databases/$(database)/documents/admins/$(request.auth.uid))`. Unverified emails cannot escalate to admin.
4. **Privilege Escalation Prevention**: Users creating `/users/{userId}` MUST set `role == 'user'` and `uid == request.auth.uid`. Users cannot modify their own `role` field on update.
5. **2-Tier PR Approval Threshold & Locking**:
   - New PRs MUST start in `status == 'Pending Manager Approval'` with `is_locked == 0` and `converted_po_number == null`.
   - Tier 1 approval on a PR with `inr_equivalent_total > 50000` MUST transition to `'Pending Director Approval'` (cannot shortcut directly to `'Approved'`).
   - Tier 1 approval on a PR with `inr_equivalent_total <= 50000` transitions directly to `'Approved'` with `is_locked == 1`.
   - Tier 2 review from `'Pending Director Approval'` transitions to `'Approved'` or `'Rejected'` with `is_locked == 1`.
   - Finalized PRs (`Rejected` or already converted `Approved` PRs) cannot have approval fields modified.
6. **GST / e-Way Bill & Permanent PO Closure Integrity**:
   - New POs MUST start in `status == 'Open'`, `logistics_stage == 1`, `three_way_match == 0`, `grn_number == null`.
   - Domestic INR POs exceeding ₹50,000 advancing to `logistics_stage >= 3` MUST provide a valid 12-digit numeric `eway_bill_number`.
   - Closing a PO (`Open` -> `Closed`) REQUIRES `three_way_match == 1`, `logistics_stage == 5`, valid `grn_number` (`GRN-2026-XXXX`), `received_quantity > 0`, `vendor_invoice_number`, and `settlement_notes` (>= 6 chars).
   - Once `status == 'Closed'`, the PO is **permanently immutable** (`update` denied).
7. **Immutable Compliance Logs**: `auditLogs` and `emailNotifications` are strictly append-only (`update: if false; delete: if false;`).
8. **Strict Type, Length, Regex & Timestamp Validation**: Every string has `.size()` bounds; HSN (`^\d{8}$`), GSTIN (`^([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}|URP-EXPORT)$`), and e-Way Bill (`^\d{12}$`) are validated via regex; `createdAt`/`updatedAt` require `request.time`.

## 2. Adversarial Test Matrix ("Dirty Dozen")
1. **Cross-Tenant Read**: User B attempts `get`/`list` on User A's `vendors` or `purchaseOrders` -> **DENIED**.
2. **Role Self-Escalation**: User A creates `/users/{uidA}` with `role: "admin"` or updates `role` to `"admin"` -> **DENIED**.
3. **Unverified Admin Email Spoof**: Token with `email: "rakshithmr357@gmail.com"` and `email_verified: false` -> **DENIED**.
4. **PR Director Threshold Bypass**: User attempts to transition a `₹120,000` PR directly from `Pending Manager Approval` to `Approved` -> **DENIED**.
5. **PR Initial State Shortcutting**: User attempts to create a PR directly with `status: "Approved"` -> **DENIED**.
6. **Locked PR Tampering**: User attempts to edit `grand_total` or `status` on an already `Rejected` or `Approved` PR -> **DENIED**.
7. **Missing e-Way Bill on Dispatch**: User attempts to move an INR `₹85,000` PO to `logistics_stage: 3` without a 12-digit `eway_bill_number` -> **DENIED**.
8. **Closed PO Tampering**: User attempts to modify `settlement_notes` or reopen a `Closed` PO -> **DENIED**.
9. **3-Way Match Bypass on GRN Closure**: User attempts to set PO `status: "Closed"` with `three_way_match: 0` -> **DENIED**.
10. **Audit Log Mutation / Deletion**: User (or even Admin) attempts `update` or `delete` on `/auditLogs/{logId}` -> **DENIED**.
11. **Malformed Compliance Fields**: Material with 7-digit HSN or Vendor with invalid GSTIN -> **DENIED**.
12. **Payload Injection / Shadow Fields**: Creating a ticket or PO with an extra unknown key `isAdminOverride: true` or forged `createdAt` timestamp != `request.time` -> **DENIED**.
