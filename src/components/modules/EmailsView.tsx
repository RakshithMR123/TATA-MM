import { useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Lock,
  Mail,
  RotateCw,
  Search,
  Send,
  X,
} from 'lucide-react';
import type {
  EmailNotification,
  EmailRule,
  PurchaseOrder,
  PurchaseRequisition,
  SmtpStatus,
  UserRole,
} from '../../types/erp';
import { formatDateTime } from '../../lib/api';
import {
  resendEmailNotification,
  sendDocumentEmail,
  updateEmailRule,
} from '../../lib/firestoreErp';
import { StatusBadge } from '../StatusBadge';

interface EmailsViewProps {
  userId: string;
  activeRole: UserRole;
  emailRules: EmailRule[];
  emailNotifications: EmailNotification[];
  smtpStatus: SmtpStatus;
  purchaseOrders: PurchaseOrder[];
  requisitions: PurchaseRequisition[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export function EmailsView({
  userId,
  activeRole,
  emailRules,
  emailNotifications,
  smtpStatus,
  purchaseOrders,
  requisitions,
  onRefresh,
  onNotify,
}: EmailsViewProps) {
  const [activeTab, setActiveTab] = useState<'outbox' | 'rules'>('outbox');
  const [search, setSearch] = useState('');
  const [selectedEmail, setSelectedEmail] = useState<EmailNotification | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);

  // Manual quick-dispatch form state
  const [showSendForm, setShowSendForm] = useState(false);
  const [docType, setDocType] = useState<'PO' | 'PR'>('PO');
  const [selectedDocId, setSelectedDocId] = useState<string>(
    purchaseOrders[0] ? purchaseOrders[0].id : ''
  );
  const [recipientEmail, setRecipientEmail] = useState<string>(
    purchaseOrders[0]?.vendor_email ?? ''
  );
  const [customNote, setCustomNote] = useState('');
  const [sendingManual, setSendingManual] = useState(false);

  // Rule editing state
  const [ruleDrafts, setRuleDrafts] = useState<
    Record<string, { enabled: boolean; recipient: string }>
  >({});
  const [savingRuleKey, setSavingRuleKey] = useState<string | null>(null);

  const canManageRules = activeRole === 'System Admin';

  const filteredEmails = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return emailNotifications;
    return emailNotifications.filter(
      (e) =>
        e.document_id.toLowerCase().includes(q) ||
        e.recipient_email.toLowerCase().includes(q) ||
        e.subject.toLowerCase().includes(q) ||
        e.event_key.toLowerCase().includes(q)
    );
  }, [emailNotifications, search]);

  const handleDocTypeChange = (nextType: 'PO' | 'PR') => {
    setDocType(nextType);
    if (nextType === 'PO') {
      const firstPo = purchaseOrders[0];
      setSelectedDocId(firstPo ? firstPo.id : '');
      setRecipientEmail(firstPo?.vendor_email ?? '');
    } else {
      const firstPr = requisitions[0];
      setSelectedDocId(firstPr ? firstPr.id : '');
      setRecipientEmail('director.approvals@tata-mm.in');
    }
  };

  const handleManualSend = async (e: FormEvent) => {
    e.preventDefault();
    const target =
      docType === 'PO'
        ? purchaseOrders.find((p) => p.id === selectedDocId)
        : requisitions.find((r) => r.id === selectedDocId);
    if (!target) {
      onNotify('error', 'Please select a valid document to send.');
      return;
    }

    setSendingManual(true);
    try {
      const dispatched = await sendDocumentEmail(
        userId,
        activeRole,
        docType,
        target,
        recipientEmail,
        customNote,
        emailRules
      );
      onNotify(
        'success',
        `Email dispatched for ${dispatched.document_id} to ${dispatched.recipient_email} (${dispatched.delivery_status}).`
      );
      setCustomNote('');
      setShowSendForm(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to dispatch email.');
    } finally {
      setSendingManual(false);
    }
  };

  const handleResend = async (email: EmailNotification) => {
    setResendingId(email.id);
    try {
      const resent = await resendEmailNotification(userId, activeRole, email);
      onNotify(
        'success',
        `Resent notification for ${resent.document_id} to ${resent.recipient_email} (${resent.delivery_status}).`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Resend failed.');
    } finally {
      setResendingId(null);
    }
  };

  const getRuleDraft = (rule: EmailRule) => {
    return (
      ruleDrafts[rule.event_key] ?? {
        enabled: rule.enabled === 1,
        recipient: rule.recipient_override ?? '',
      }
    );
  };

  const handleSaveRule = async (rule: EmailRule) => {
    const draft = getRuleDraft(rule);
    setSavingRuleKey(rule.event_key);
    try {
      await updateEmailRule(userId, activeRole, rule, draft.enabled, draft.recipient);
      onNotify('success', `Saved automation rule "${rule.label}".`);
      setRuleDrafts((prev) => {
        const next = { ...prev };
        delete next[rule.event_key];
        return next;
      });
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save rule.');
    } finally {
      setSavingRuleKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Transport Banner & Quick Dispatch Action */}
      <section className="bg-white border border-slate-200 rounded-lg px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold text-slate-900">
              Automated Workflow Email Engine
            </h2>
            <StatusBadge
              status={smtpStatus.configured ? 'Live SMTP Active' : 'Outbox Preview Mode'}
            />
          </div>
          <p className="text-xs text-slate-500">
            {smtpStatus.configured
              ? `Delivering real-time workflow notifications via ${smtpStatus.host} from ${smtpStatus.from}.`
              : 'All workflow triggers automatically generate and log executive emails below. Add SMTP_HOST, SMTP_USER, and SMTP_PASS in Secrets to send via external mail servers.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowSendForm((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
          {showSendForm ? 'Close Dispatch Form' : 'Send Document Email'}
        </button>
      </section>

      {/* Manual Document Email Dispatch Panel */}
      {showSendForm && (
        <section className="bg-white border border-slate-200 rounded-lg p-6">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">
            Dispatch Official PR or PO Email Notification
          </h3>
          <form onSubmit={handleManualSend} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Document Type
                </label>
                <select
                  value={docType}
                  onChange={(e) => handleDocTypeChange(e.target.value as 'PO' | 'PR')}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                >
                  <option value="PO">Purchase Order</option>
                  <option value="PR">Requisition (PR)</option>
                </select>
              </div>

              <div className="md:col-span-5">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Select Document
                </label>
                <select
                  required
                  value={selectedDocId}
                  onChange={(e) => {
                    setSelectedDocId(e.target.value);
                    if (docType === 'PO') {
                      const po = purchaseOrders.find((p) => String(p.id) === e.target.value);
                      if (po) setRecipientEmail(po.vendor_email);
                    }
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                >
                  {docType === 'PO'
                    ? purchaseOrders.map((po) => (
                        <option key={po.id} value={po.id}>
                          {po.po_number} — {po.vendor_name} ({po.mm_code})
                        </option>
                      ))
                    : requisitions.map((pr) => (
                        <option key={pr.id} value={pr.id}>
                          {pr.pr_number} — {pr.mm_code} ({pr.status})
                        </option>
                      ))}
                </select>
              </div>

              <div className="md:col-span-5">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Recipient Email Address
                </label>
                <input
                  type="email"
                  required
                  value={recipientEmail}
                  onChange={(e) => setRecipientEmail(e.target.value)}
                  placeholder="vendor@company.in"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-9">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Additional Cover Note (Optional)
                </label>
                <input
                  type="text"
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value)}
                  placeholder="e.g., Please confirm dispatch schedule and share 12-digit e-Way Bill upon loading."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                />
              </div>
              <div className="md:col-span-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowSendForm(false)}
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={sendingManual || !selectedDocId}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-50 rounded-md whitespace-nowrap"
                >
                  {sendingManual ? 'Dispatching...' : 'Send Email Now'}
                </button>
              </div>
            </div>
          </form>
        </section>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('outbox')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
            activeTab === 'outbox'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Email Dispatch Outbox ({emailNotifications.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('rules')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
            activeTab === 'rules'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Trigger Rules &amp; Recipients ({emailRules.filter((r) => r.enabled === 1).length}/{emailRules.length} Active)
        </button>
      </div>

      {/* Tab 1: Dispatch Outbox */}
      {activeTab === 'outbox' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Dispatched Email Ledger
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Inspect full rendered automated notifications triggered across approvals, PO issuance, e-Way Bills, and GRN closure
              </p>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search doc ID, recipient, subject..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md w-64 focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
              />
            </div>
          </div>

          {filteredEmails.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-slate-500">
              No dispatched email records match your search.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-3 px-6">Timestamp</th>
                    <th className="py-3 px-4">Document &amp; Trigger</th>
                    <th className="py-3 px-4">Recipient</th>
                    <th className="py-3 px-4">Subject</th>
                    <th className="py-3 px-4">Delivery Status</th>
                    <th className="py-3 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredEmails.map((email) => (
                    <tr key={email.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-6 font-mono tabular-nums text-slate-500 whitespace-nowrap align-top">
                        {formatDateTime(email.created_at)}
                      </td>
                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900">
                          {email.document_id}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                          {email.event_key}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <div className="font-medium text-slate-900">
                          {email.recipient_email}
                        </div>
                        {email.cc_email && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            CC: {email.cc_email}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top max-w-sm">
                        <div className="font-medium text-slate-800 line-clamp-2">
                          {email.subject}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Triggered by {email.triggered_by_role}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <StatusBadge status={email.delivery_status} />
                      </td>
                      <td className="py-3.5 px-6 align-top text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedEmail(email)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                          >
                            <Mail className="w-3.5 h-3.5" />
                            Preview
                          </button>
                          {canManageRules && (
                            <button
                              type="button"
                              disabled={resendingId === email.id}
                              onClick={() => handleResend(email)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0070F2] bg-sky-50 hover:bg-sky-100 disabled:opacity-50 rounded-md whitespace-nowrap"
                            >
                              <RotateCw className="w-3 h-3" />
                              {resendingId === email.id ? 'Sending' : 'Resend'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Automation Rules */}
      {activeTab === 'rules' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                P2P Event Automation Rules
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Configure which procurement milestones fire automated emails and manage internal recipient / CC addresses
              </p>
            </div>
            {!canManageRules && (
              <div className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                <Lock className="w-3.5 h-3.5" />
                Sign in as System Admin to edit rules
              </div>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {emailRules.map((rule) => {
              const draft = getRuleDraft(rule);
              const isDirty = Boolean(ruleDrafts[rule.event_key]);
              const isVendorEvent =
                rule.event_key === 'PO_ISSUED_VENDOR' || rule.event_key === 'GRN_PO_CLOSED';

              return (
                <div
                  key={rule.event_key}
                  className="px-6 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center"
                >
                  <div className="lg:col-span-5">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {rule.label}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {rule.event_key}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">{rule.description}</p>
                  </div>

                  <div className="lg:col-span-4">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {isVendorEvent
                        ? 'Internal CC Email (Primary goes to Vendor Email)'
                        : 'Target Recipient Email'}
                    </label>
                    <input
                      type="email"
                      disabled={!canManageRules}
                      value={draft.recipient}
                      onChange={(e) =>
                        setRuleDrafts((prev) => ({
                          ...prev,
                          [rule.event_key]: {
                            enabled: draft.enabled,
                            recipient: e.target.value,
                          },
                        }))
                      }
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#0070F2]"
                    />
                  </div>

                  <div className="lg:col-span-3 flex items-center justify-end gap-3">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={!canManageRules}
                        checked={draft.enabled}
                        onChange={(e) =>
                          setRuleDrafts((prev) => ({
                            ...prev,
                            [rule.event_key]: {
                              enabled: e.target.checked,
                              recipient: draft.recipient,
                            },
                          }))
                        }
                        className="w-4 h-4 rounded border-slate-300 text-[#0070F2] focus:ring-[#0070F2]"
                      />
                      <span>{draft.enabled ? 'Active' : 'Paused'}</span>
                    </label>

                    {canManageRules && (
                      <button
                        type="button"
                        disabled={!isDirty || savingRuleKey === rule.event_key}
                        onClick={() => handleSaveRule(rule)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] disabled:opacity-40 rounded-md whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {savingRuleKey === rule.event_key ? 'Saving' : 'Save'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Safe Email Preview Reader Modal */}
      {selectedEmail && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={selectedEmail.subject}
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full overflow-hidden shadow-xl">
            <div className="px-6 py-4 bg-[#0F172A] text-white flex items-start justify-between gap-4">
              <div>
                <div className="text-[11px] text-slate-400 font-mono">
                  TATA MM Automated Dispatch · {selectedEmail.event_key}
                </div>
                <div className="text-sm font-semibold mt-1">
                  {selectedEmail.subject}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEmail(null)}
                className="p-1 text-slate-300 hover:text-white rounded"
                aria-label="Close email preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div>
                <span className="text-slate-500">To:</span>{' '}
                <span className="font-medium text-slate-900">
                  {selectedEmail.recipient_email}
                </span>
                {selectedEmail.cc_email && (
                  <span className="text-slate-500"> · CC: {selectedEmail.cc_email}</span>
                )}
              </div>
              <div className="sm:text-right font-mono tabular-nums text-slate-500">
                {formatDateTime(selectedEmail.created_at)}
              </div>
            </div>

            <div className="p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <span className="font-mono text-xs font-semibold text-slate-900">
                  Document Reference: {selectedEmail.document_id}
                </span>
                <StatusBadge status={selectedEmail.delivery_status} />
              </div>

              <div className="text-xs leading-relaxed text-slate-700 whitespace-pre-line font-sans bg-slate-50/60 border border-slate-200 rounded-md p-4">
                {selectedEmail.body_text}
              </div>

              {selectedEmail.error_message && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-3 py-2">
                  SMTP Error: {selectedEmail.error_message}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                {canManageRules && (
                  <button
                    type="button"
                    disabled={resendingId === selectedEmail.id}
                    onClick={() => handleResend(selectedEmail)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0070F2] bg-sky-50 hover:bg-sky-100 rounded-md"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    Resend Notification
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedEmail(null)}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-md"
                >
                  Close Preview
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
