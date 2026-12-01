/**
 * Phase 0 Payload-First Security Test Suite specification for PanetónERP.
 * Verifies that all 12 Dirty Dozen adversarial payloads map to PERMISSION_DENIED
 * against firestore.rules (Shared Workspace + 3-Role RBAC).
 */

export interface SecurityTestCase {
  id: string;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  rationale: string;
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 'DD-01',
    name: 'Unauthenticated Product Create',
    collection: 'products',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'request.auth == null blocked at gate.',
  },
  {
    id: 'DD-02',
    name: 'Unverified Email Customer Create',
    collection: 'customers',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'request.auth.token.email_verified == true required.',
  },
  {
    id: 'DD-03',
    name: 'Uninvited Account Workspace List',
    collection: 'products',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    rationale: 'Active membership in workspaceMembers/{email} required.',
  },
  {
    id: 'DD-04',
    name: 'Self Role Escalation on WorkspaceMember',
    collection: 'workspaceMembers',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Non-admin members may only update uid, displayName, and updatedAt.',
  },
  {
    id: 'DD-05',
    name: 'First-Admin Workspace Hijack',
    collection: 'workspaces',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Creation denied once /workspaces/erp_workspace already exists.',
  },
  {
    id: 'DD-06',
    name: 'Baker PII Scrape on Customers',
    collection: 'customers',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    rationale: 'Only administrador and caja roles can read or list customer PII.',
  },
  {
    id: 'DD-07',
    name: 'Cashier Unauthorized Production Write',
    collection: 'productions',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Only administrador and panadero roles can create productions.',
  },
  {
    id: 'DD-08',
    name: 'Shadow Ghost Field on Product',
    collection: 'products',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'keys().hasOnly(...) rejects unapproved fields.',
  },
  {
    id: 'DD-09',
    name: 'Negative or Overcommitted Stock Injection',
    collection: 'lots',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'isValidLot() enforces physicalStock >= 0 and committedStock <= physicalStock.',
  },
  {
    id: 'DD-10',
    name: 'Orphan Production Without Atomic Lot',
    collection: 'productions',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'exists() on productId and existsAfter() on lotId required.',
  },
  {
    id: 'DD-11',
    name: 'Immutable Audit Ledger Tampering',
    collection: 'auditLogs',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'auditLogs is append-only; update and delete are false.',
  },
  {
    id: 'DD-12',
    name: 'Terminal State Bypass & Timestamp Forgery',
    collection: 'sales',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'existing().status == "anulada" locks document and updatedAt == request.time required.',
  },
];
