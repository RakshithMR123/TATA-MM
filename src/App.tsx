import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  FileSpreadsheet,
  KeyRound,
  LayoutDashboard,
  Link2,
  Lock,
  LogOut,
  Mail,
  Menu,
  Package,
  RefreshCw,
  ShieldCheck,
  Ticket as TicketIcon,
  Truck,
  X,
} from 'lucide-react';
import { auth, FIREBASE_PROJECT_ID } from './firebase';
import {
  PRIMARY_ADMIN_EMAIL,
  ROLES,
  type BootstrapPayload,
  type ModuleKey,
  type UserRole,
} from './types/erp';
import {
  fetchWorkspaceData,
  updateFxRate,
  verifyUserEmailAccess,
  type AccessVerificationResult,
} from './lib/firestoreErp';
import { LoginPage } from './components/LoginPage';
import { TataBrandLogo, TataWordmark } from './components/TataBrand';
import { DashboardView } from './components/modules/DashboardView';
import { TicketsView } from './components/modules/TicketsView';
import { MaterialsView } from './components/modules/MaterialsView';
import { RequisitionsView } from './components/modules/RequisitionsView';
import { PurchaseOrdersView } from './components/modules/PurchaseOrdersView';
import { LogisticsView } from './components/modules/LogisticsView';
import { GrnClosureView } from './components/modules/GrnClosureView';
import { EmailsView } from './components/modules/EmailsView';
import { ComplianceView } from './components/modules/ComplianceView';
import { SapIntegrationView } from './components/modules/SapIntegrationView';
import { AccessAdminView } from './components/modules/AccessAdminView';

const ROLE_STORAGE_KEY = 'tata_mm_active_role';

function getStoredRole(): UserRole {
  try {
    const saved = window.localStorage.getItem(ROLE_STORAGE_KEY);
    if (saved && (ROLES as readonly string[]).includes(saved)) {
      return saved as UserRole;
    }
  } catch {
    // Fallback to default role if storage is unavailable
  }
  return 'System Admin';
}

interface NavItem {
  key: ModuleKey;
  label: string;
  breadcrumb: string;
  group: 'Overview' | 'Procure-to-Pay' | 'Governance';
  icon: typeof LayoutDashboard;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  {
    key: 'dashboard',
    label: 'Executive Dashboard',
    breadcrumb: 'Executive Dashboard',
    group: 'Overview',
    icon: LayoutDashboard,
  },
  {
    key: 'tickets',
    label: 'Ticket Raising',
    breadcrumb: 'Employee Ticket Portal',
    group: 'Procure-to-Pay',
    icon: TicketIcon,
  },
  {
    key: 'materials',
    label: 'Material Master (MM)',
    breadcrumb: 'Material Master (MM Codes)',
    group: 'Procure-to-Pay',
    icon: Package,
  },
  {
    key: 'requisitions',
    label: 'PR & Approvals',
    breadcrumb: 'Purchase Requisitions & 2-Tier Approvals',
    group: 'Procure-to-Pay',
    icon: FileCheck2,
  },
  {
    key: 'purchase-orders',
    label: 'Purchase Orders',
    breadcrumb: 'Purchase Order Generation',
    group: 'Procure-to-Pay',
    icon: FileSpreadsheet,
  },
  {
    key: 'logistics',
    label: 'Tracking & e-Way Bill',
    breadcrumb: 'Material Tracking & e-Way Bill',
    group: 'Procure-to-Pay',
    icon: Truck,
  },
  {
    key: 'grn',
    label: 'GRN & PO Closure',
    breadcrumb: 'Goods Receipt Note & PO Closure',
    group: 'Procure-to-Pay',
    icon: ClipboardCheck,
  },
  {
    key: 'emails',
    label: 'Automated Emails',
    breadcrumb: 'Automated Workflow Emails & Rules',
    group: 'Governance',
    icon: Mail,
  },
  {
    key: 'compliance',
    label: 'Compliance & Audit',
    breadcrumb: 'Compliance Master & Audit Trail',
    group: 'Governance',
    icon: ShieldCheck,
  },
  {
    key: 'sap-integration',
    label: 'SAP Integration',
    breadcrumb: 'SAP S/4HANA & ECC OData Connector',
    group: 'Governance',
    icon: Link2,
  },
  {
    key: 'access-control',
    label: 'Access Control',
    breadcrumb: 'Email Access Control (Admin Only)',
    group: 'Governance',
    icon: KeyRound,
    adminOnly: true,
  },
];

const NAV_GROUPS: Array<NavItem['group']> = [
  'Overview',
  'Procure-to-Pay',
  'Governance',
];

const RTDB_RULES_JSON = `{
  "rules": {
    "accessControl": {
      "policyMode": {
        ".read": "auth != null",
        ".write": "auth != null && (auth.token.email === 'rakshithmr357@gmail.com' || (root.child('accessControl/allowedEmails').child(auth.token.email.toLowerCase().replace('.', ',')).child('active').val() === true && root.child('accessControl/allowedEmails').child(auth.token.email.toLowerCase().replace('.', ',')).child('is_admin').val() === true))"
      },
      "allowedEmails": {
        ".read": "auth != null && (auth.token.email === 'rakshithmr357@gmail.com' || (root.child('accessControl/allowedEmails').child(auth.token.email.toLowerCase().replace('.', ',')).child('active').val() === true && root.child('accessControl/allowedEmails').child(auth.token.email.toLowerCase().replace('.', ',')).child('is_admin').val() === true))",
        ".write": "auth != null && (auth.token.email === 'rakshithmr357@gmail.com' || (root.child('accessControl/allowedEmails').child(auth.token.email.toLowerCase().replace('.', ',')).child('active').val() === true && root.child('accessControl/allowedEmails').child(auth.token.email.toLowerCase().replace('.', ',')).child('is_admin').val() === true))",
        "$emailKey": {
          ".read": "auth != null && auth.token.email.toLowerCase().replace('.', ',') === $emailKey"
        }
      }
    },
    "workspaces": {
      "$uid": {
        ".read": "auth != null && (auth.uid === $uid || auth.token.email === 'rakshithmr357@gmail.com')",
        ".write": "auth != null && (auth.uid === $uid || auth.token.email === 'rakshithmr357@gmail.com')"
      }
    }
  }
}`;

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [copiedRules, setCopiedRules] = useState<boolean>(false);

  const [activeRole, setActiveRole] = useState<UserRole>(getStoredRole);
  const handleSelectRole = useCallback((nextRole: UserRole) => {
    setActiveRole(nextRole);
    try {
      window.localStorage.setItem(ROLE_STORAGE_KEY, nextRole);
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, []);
  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard');
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [checkingAccess, setCheckingAccess] = useState<boolean>(false);
  const [accessCheck, setAccessCheck] = useState<AccessVerificationResult | null>(null);

  // FX Rate edit state
  const [editingFx, setEditingFx] = useState<boolean>(false);
  const [fxInput, setFxInput] = useState<string>('84.00');
  const [savingFx, setSavingFx] = useState<boolean>(false);

  // Toast feedback
  const [toast, setToast] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const notify = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Listen to Firebase Auth state before any database reads
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setData(null);
        setLoading(false);
        setLoadError(null);
        setAccessCheck(null);
        setCheckingAccess(false);
      }
    });
    return () => unsubscribe();
  }, []);

  // Keep admin-only module inaccessible for non-admin roles
  useEffect(() => {
    if (activeModule === 'access-control' && activeRole !== 'System Admin') {
      setActiveModule('dashboard');
    }
  }, [activeModule, activeRole]);

  const checkAccess = useCallback(async () => {
    if (!user) return;
    setCheckingAccess(true);
    try {
      const result = await verifyUserEmailAccess(user, activeRole);
      setAccessCheck(result);
    } catch {
      setAccessCheck({
        authorized: false,
        reason: 'not_whitelisted',
        allowedRoles: [],
        isAdminEmail: false,
        policyMode: 'allowlist_all',
      });
    } finally {
      setCheckingAccess(false);
    }
  }, [user, activeRole]);

  useEffect(() => {
    if (authReady && user) {
      void checkAccess();
    }
  }, [authReady, user, checkAccess]);

  const loadData = useCallback(
    async (isBackground = false) => {
      if (!user) return;
      if (isBackground) setRefreshing(true);
      else setLoading(true);
      try {
        const payload = await fetchWorkspaceData(user);
        setData(payload);
        setFxInput(payload.settings.fxRateUsdInr.toFixed(2));
        setLoadError(null);
      } catch (err) {
        let message = 'Unable to load TATA MM workspace from Firebase Realtime Database.';
        if (err instanceof Error) {
          try {
            const parsed = JSON.parse(err.message) as { error?: string };
            message = parsed.error || err.message;
          } catch {
            message = err.message;
          }
        }
        if (message.toLowerCase().includes('permission_denied') || message.toLowerCase().includes('permission denied')) {
          message = `Firebase Realtime Database denied access for project "${FIREBASE_PROJECT_ID}". Update your Realtime Database Rules (from database.rules.json) and click Publish, then click Retry Connection.`;
        }
        setLoadError(message);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user]
  );

  useEffect(() => {
    if (authReady && user && accessCheck?.authorized) {
      void loadData(false);
    }
  }, [authReady, user, accessCheck?.authorized, loadData]);

  const handleSignOut = async () => {
    try {
      await signOut(auth);
      setData(null);
      setActiveModule('dashboard');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Sign out failed.');
    }
  };

  const canEditFx = activeRole === 'System Admin';

  const handleSaveFx = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSavingFx(true);
    try {
      const updated = await updateFxRate(user.uid, activeRole, Number(fxInput));
      setEditingFx(false);
      notify(
        'success',
        `Exchange rate saved: 1 USD = ₹${updated.fxRateUsdInr.toFixed(2)}.`
      );
      await loadData(true);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update FX rate.');
    } finally {
      setSavingFx(false);
    }
  };

  // Loading auth state splash
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B1220] flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-slate-300">
          <TataBrandLogo size="sm" />
          <span className="font-display text-sm font-medium tracking-tight">
            Connecting to TATA MM Firebase Workspace...
          </span>
        </div>
      </div>
    );
  }

  // Focused Sign-In Page when unauthenticated
  if (!user) {
    return (
      <LoginPage
        selectedRole={activeRole}
        onSelectRole={handleSelectRole}
      />
    );
  }

  // Verifying email authorization against admin allowlist
  if (checkingAccess || !accessCheck) {
    return (
      <div className="min-h-screen bg-[#0B1220] flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-slate-300">
          <TataBrandLogo size="sm" />
          <span className="font-display text-sm font-medium tracking-tight">
            Verifying access permissions...
          </span>
        </div>
      </div>
    );
  }

  // Block unauthorized emails or unauthorized role selections
  if (!accessCheck.authorized) {
    const signedInEmail = user.email || 'Unknown account';
    const headline =
      accessCheck.reason === 'revoked'
        ? 'Account Access Suspended'
        : accessCheck.reason === 'admin_not_permitted'
          ? 'System Admin Access Restricted'
          : accessCheck.reason === 'role_not_permitted'
            ? 'Role Not Authorized'
            : 'Email Access Restricted';

    const detail =
      accessCheck.reason === 'revoked'
        ? `Access for ${signedInEmail} has been suspended by a System Admin. Contact ${PRIMARY_ADMIN_EMAIL} to restore access.`
        : accessCheck.reason === 'admin_not_permitted'
          ? `${signedInEmail} is not authorized to sign in as System Admin. Only approved admin emails can access System Admin.`
          : accessCheck.reason === 'role_not_permitted'
            ? `${signedInEmail} is not authorized for "${activeRole}". You can continue using one of your approved roles below.`
            : `${signedInEmail} has not been granted access to TATA MM. Ask a System Admin (${PRIMARY_ADMIN_EMAIL}) to add your email in Access Control.`;

    return (
      <main className="min-h-screen bg-[#0B1220] flex flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-[440px] flex flex-col items-center">
          <div className="flex flex-col items-center text-center mb-7">
            <div className="flex items-center gap-3">
              <TataBrandLogo size="lg" />
              <TataWordmark size="lg" />
            </div>
            <p className="text-xs text-slate-400 mt-2 tracking-wide">
              Electronics System Solutions
            </p>
          </div>

          <div className="w-full bg-white border border-slate-200 rounded-xl p-7 shadow-sm text-center">
            <div className="w-11 h-11 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center mx-auto mb-4">
              <Lock className="w-5 h-5 text-rose-600" />
            </div>
            <h1 className="font-display text-lg font-bold text-slate-900">
              {headline}
            </h1>
            <p className="text-xs text-slate-600 mt-2 leading-relaxed">
              {detail}
            </p>

            <div className="mt-4 py-2.5 px-3 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600 flex items-center justify-center gap-2 flex-wrap">
              <span className="font-medium text-slate-900">{signedInEmail}</span>
              <span aria-hidden="true">·</span>
              <span>Requested: {activeRole}</span>
            </div>

            {accessCheck.allowedRoles.length > 0 && (
              <div className="mt-5 space-y-2">
                <div className="text-[11px] font-medium text-slate-500">
                  Continue with an authorized role
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {accessCheck.allowedRoles.map((role) => (
                    <button
                      key={role}
                      type="button"
                      onClick={() => handleSelectRole(role)}
                      className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0070F2] hover:bg-[#085CAF] rounded-md transition-colors cursor-pointer"
                    >
                      Continue as {role}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void checkAccess()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Re-check Access
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const getBadgeCount = (key: ModuleKey): number | null => {
    if (!data) return null;
    if (key === 'tickets' && data.kpis.openTickets > 0) return data.kpis.openTickets;
    if (key === 'requisitions') {
      const totalPending =
        data.kpis.pendingManagerPrs + data.kpis.pendingDirectorPrs;
      return totalPending > 0 ? totalPending : null;
    }
    if (key === 'logistics' && data.kpis.activeOpenPos > 0) {
      return data.kpis.activeOpenPos;
    }
    if (key === 'emails' && data.kpis.emailsDispatched > 0) {
      return data.kpis.emailsDispatched;
    }
    if (key === 'access-control') {
      const activeCount = data.accessControl.grants.filter((g) => g.active).length;
      return activeCount > 0 ? activeCount : null;
    }
    return null;
  };

  const visibleNavItems = NAV_ITEMS.filter(
    (item) => !item.adminOnly || activeRole === 'System Admin'
  );

  const currentNav =
    visibleNavItems.find((item) => item.key === activeModule) ?? visibleNavItems[0];

  const handleNavigate = (module: ModuleKey) => {
    setActiveModule(module);
    setMobileNavOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0B1220] text-slate-200 select-none border-r border-slate-800/80">
      {/* Brand Zone */}
      <div className="px-5 py-4 border-b border-slate-800/90 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <TataBrandLogo size="sm" />
          <div>
            <div className="flex items-center leading-none">
              <TataWordmark size="sm" />
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              TATA MM &amp; Procure-to-Pay
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1 text-slate-400 hover:text-white"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Grouped Module Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4" aria-label="ERP Modules">
        {NAV_GROUPS.map((group) => (
          <div key={group}>
            <div className="px-3 mb-1.5 text-[11px] font-medium text-slate-500">
              {group}
            </div>
            <div className="space-y-0.5">
              {visibleNavItems.filter((item) => item.group === group).map((item) => {
                const Icon = item.icon;
                const isActive = activeModule === item.key;
                const count = getBadgeCount(item.key);

                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleNavigate(item.key)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-md text-xs font-medium transition-colors text-left ${
                      isActive
                        ? 'bg-[#0070F2] text-white shadow-xs'
                        : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0 opacity-90" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {count !== null && (
                      <span
                        className={`font-mono tabular-nums text-[11px] shrink-0 ${
                          isActive ? 'text-sky-100 font-semibold' : 'text-slate-400'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Dual-Currency FX Rate Control */}
      <div className="px-4 py-3 border-t border-slate-800/90 bg-slate-950/40">
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>USD / INR FX Basis</span>
          {canEditFx && !editingFx && (
            <button
              type="button"
              onClick={() => setEditingFx(true)}
              className="text-sky-400 hover:text-sky-300 font-medium"
            >
              Edit
            </button>
          )}
        </div>

        {editingFx ? (
          <form onSubmit={handleSaveFx} className="mt-2 space-y-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-mono text-slate-400 shrink-0">1 USD = ₹</span>
              <input
                type="number"
                step="0.01"
                min="10"
                max="500"
                required
                value={fxInput}
                onChange={(e) => setFxInput(e.target.value)}
                className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-[#162033] text-white border border-slate-700 rounded focus:outline-none focus:ring-1 focus:ring-[#0070F2]"
              />
            </div>
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEditingFx(false);
                  if (data) setFxInput(data.settings.fxRateUsdInr.toFixed(2));
                }}
                className="px-2 py-1 text-[11px] text-slate-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingFx}
                className="px-2.5 py-1 text-[11px] font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] rounded disabled:opacity-50"
              >
                {savingFx ? 'Saving' : 'Save'}
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-white">
            1 USD = ₹{(data?.settings.fxRateUsdInr ?? 84).toFixed(2)}
          </div>
        )}
        <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
          Director Threshold: &gt; ₹50,000
        </div>
      </div>

      {/* Signed-in Firebase User Footer */}
      <div className="px-4 py-3 border-t border-slate-800/90 bg-slate-950/70 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-medium text-white truncate">
            {user.displayName || 'Authenticated User'}
          </div>
          <div className="text-[11px] text-slate-400 truncate">
            {user.email}
          </div>
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-md shrink-0"
          title="Sign out of Firebase"
          aria-label="Sign out"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F4F6F9] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[264px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-[272px] max-w-[85vw] h-full z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 text-slate-600 hover:text-slate-900 rounded"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 hidden sm:inline">TATA MM</span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-slate-900 truncate">
                {currentNav.breadcrumb}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={() => void loadData(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
              />
              Sync Data
            </button>
          </div>
        </header>

        {/* Inline Toast Banner */}
        {toast && (
          <div className="px-6 pt-4 max-w-[1440px] w-full mx-auto">
            <div
              role="status"
              className={`flex items-center justify-between gap-3 px-4 py-3 rounded-md border text-xs font-medium ${
                toast.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              <div className="flex items-center gap-2">
                {toast.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>{toast.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-slate-500 hover:text-slate-800 p-0.5"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Active Module Viewport */}
        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
          {loading ? (
            <div className="space-y-6" aria-busy="true">
              <div className="h-24 bg-slate-200/70 rounded-lg animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                {[1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    className="h-32 bg-white border border-slate-200 rounded-lg p-5 animate-pulse"
                  >
                    <div className="h-3 w-24 bg-slate-200 rounded mb-4" />
                    <div className="h-7 w-12 bg-slate-200 rounded" />
                  </div>
                ))}
              </div>
              <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
            </div>
          ) : loadError || !data ? (
            <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-xl p-8">
              <div className="text-center">
                <div className="w-10 h-10 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto mb-3">
                  <AlertCircle className="w-5 h-5 text-amber-600" />
                </div>
                <p className="text-base font-semibold text-slate-900">
                  Publish Realtime Database Rules to Connect
                </p>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  {loadError}
                </p>
              </div>

              <div className="mt-5">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-medium text-slate-600">
                    Paste this JSON into Firebase Console → Realtime Database → Rules → Publish
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(RTDB_RULES_JSON).then(() => {
                        setCopiedRules(true);
                        window.setTimeout(() => setCopiedRules(false), 2500);
                      });
                    }}
                    className="text-xs font-medium text-[#0070F2] hover:text-[#085CAF] cursor-pointer"
                  >
                    {copiedRules ? 'Copied!' : 'Copy Rules'}
                  </button>
                </div>
                <pre className="p-3.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
                  {RTDB_RULES_JSON}
                </pre>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <a
                  href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/database/${FIREBASE_PROJECT_ID}-default-rtdb/rules`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] rounded-md transition-colors"
                >
                  Open {FIREBASE_PROJECT_ID} Database Rules
                </a>
                <button
                  type="button"
                  onClick={() => void loadData(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
                >
                  Retry Connection
                </button>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md transition-colors cursor-pointer"
                >
                  Sign Out
                </button>
              </div>
            </div>
          ) : (
            <>
              {activeModule === 'dashboard' && (
                <DashboardView
                  kpis={data.kpis}
                  purchaseOrders={data.purchaseOrders}
                  auditLogs={data.auditLogs}
                  fxRate={data.settings.fxRateUsdInr}
                  onNavigate={handleNavigate}
                  onNotify={notify}
                />
              )}

              {activeModule === 'tickets' && (
                <TicketsView
                  userId={user.uid}
                  activeRole={activeRole}
                  materials={data.materials}
                  tickets={data.tickets}
                  requisitions={data.requisitions}
                  emailRules={data.emailRules}
                  fxRate={data.settings.fxRateUsdInr}
                  onRefresh={() => loadData(true)}
                  onNotify={notify}
                />
              )}

              {activeModule === 'materials' && (
                <MaterialsView
                  userId={user.uid}
                  activeRole={activeRole}
                  materials={data.materials}
                  onRefresh={() => loadData(true)}
                  onNotify={notify}
                />
              )}

              {activeModule === 'requisitions' && (
                <RequisitionsView
                  userId={user.uid}
                  activeRole={activeRole}
                  materials={data.materials}
                  requisitions={data.requisitions}
                  emailRules={data.emailRules}
                  fxRate={data.settings.fxRateUsdInr}
                  onRefresh={() => loadData(true)}
                  onNotify={notify}
                />
              )}

              {activeModule === 'purchase-orders' && (
                <PurchaseOrdersView
                  userId={user.uid}
                  activeRole={activeRole}
                  requisitions={data.requisitions}
                  vendors={data.vendors}
                  purchaseOrders={data.purchaseOrders}
                  emailRules={data.emailRules}
                  onRefresh={() => loadData(true)}
                  onNotify={notify}
                />
              )}

              {activeModule === 'logistics' && (
                <LogisticsView
                  userId={user.uid}
                  activeRole={activeRole}
                  purchaseOrders={data.purchaseOrders}
                  emailRules={data.emailRules}
                  onRefresh={() => loadData(true)}
                  onNotify={notify}
                />
              )}

              {activeModule === 'grn' && (
                <GrnClosureView
                  userId={user.uid}
                  activeRole={activeRole}
                  purchaseOrders={data.purchaseOrders}
                  emailRules={data.emailRules}
                  onRefresh={() => loadData(true)}
                  onNotify={notify}
                />
              )}

              {activeModule === 'emails' && (
                <EmailsView
                  userId={user.uid}
                  activeRole={activeRole}
                  emailRules={data.emailRules}
                  emailNotifications={data.emailNotifications}
                  smtpStatus={data.smtpStatus}
                  purchaseOrders={data.purchaseOrders}
                  requisitions={data.requisitions}
                  onRefresh={() => loadData(true)}
                  onNotify={notify}
                />
              )}

              {activeModule === 'compliance' && (
                <ComplianceView
                  userId={user.uid}
                  activeRole={activeRole}
                  vendors={data.vendors}
                  materials={data.materials}
                  auditLogs={data.auditLogs}
                  kpis={data.kpis}
                  fxRate={data.settings.fxRateUsdInr}
                  onRefresh={() => loadData(true)}
                  onNotify={notify}
                />
              )}

              {activeModule === 'sap-integration' && (
                <SapIntegrationView
                  userId={user.uid}
                  activeRole={activeRole}
                  materials={data.materials}
                  requisitions={data.requisitions}
                  purchaseOrders={data.purchaseOrders}
                  auditLogs={data.auditLogs}
                  onRefresh={() => loadData(true)}
                  onNotify={notify}
                />
              )}

              {activeModule === 'access-control' && activeRole === 'System Admin' && (
                <AccessAdminView
                  userId={user.uid}
                  adminEmail={user.email || PRIMARY_ADMIN_EMAIL}
                  activeRole={activeRole}
                  accessControl={data.accessControl}
                  rtdbRulesJson={RTDB_RULES_JSON}
                  onRefresh={() => loadData(true)}
                  onNotify={notify}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
