import React, { useState, useEffect } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { KycPendingScreen } from './components/KycPendingScreen';
import { HomeView, LoansView, HistoryView, ProfileView, AppModals } from './views';
import { StaffHomeView } from './views/StaffHomeView';
import { StaffPortfolioView } from './views/StaffPortfolioView';
import { StaffCollectionModal } from './components/StaffCollectionModal';
import { AdminBackofficeModal } from './components/AdminBackofficeModal';
import { useUbiiAuth, useUbiiLoans, useUbiiTransfers, useUbiiAppData } from './hooks';
import { staffService, type StaffIdentity, type StaffLoan } from './services/staffService';
import { StaffPermission, STAFF_ROLE_LABELS } from './services/permissions';
import { AppSidebar, AppTabBar, type NavItem, type NavTab } from './components/navigation/AppNav';
import { UbiiMark } from './components/ui/Logo';
import { formatUSD } from './utils/format';
import {
  Home,
  Landmark,
  History,
  User,
  Briefcase,
  Banknote,
  AlertTriangle,
  ShieldCheck,
  X,
  CheckCircle2,
} from 'lucide-react';

type StaffTab = 'staffHome' | 'portfolio' | 'borrowers' | 'delinquency' | 'audit';

export function App() {
  const [currentTab, setCurrentTab] = useState<NavTab>('home');
  const [staffTab, setStaffTab] = useState<StaffTab>('staffHome');
  const [staffMode, setStaffMode] = useState(false);
  const [staffIdentity, setStaffIdentity] = useState<StaffIdentity | null>(null);
  const [collectionLoan, setCollectionLoan] = useState<StaffLoan | null>(null);
  const appData = useUbiiAppData();

  const auth = useUbiiAuth({
    onUserDataLoaded: (data) => {
      loans.setActiveLoan(data.activeLoan);
      transfers.setTransactions(data.transactions || []);
    },
    onDemoLoaded: (demoTxs) => {
      loans.setActiveLoan(null);
      transfers.setTransactions(demoTxs);
    },
    onLogout: () => {
      loans.setActiveLoan(null);
      transfers.setTransactions([]);
      setCurrentTab('home');
      setStaffMode(false);
      setStaffIdentity(null);
      setStaffTab('staffHome');
    },
    onToast: appData.showToast,
  });

  const transfers = useUbiiTransfers({
    user: auth.user,
    setUser: auth.setUser,
    onToast: appData.showToast,
    reloadUserData: () => {
      if (auth.user.authUserId) auth.loadSupabaseUserData(auth.user.authUserId);
    },
  });

  const loans = useUbiiLoans({
    user: auth.user,
    setUser: auth.setUser,
    isDemoMode: auth.isDemoMode,
    onToast: appData.showToast,
    onAddTransaction: transfers.addTransaction,
    reloadUserData: () => {
      if (auth.user.authUserId) auth.loadSupabaseUserData(auth.user.authUserId);
    },
  });

  // Sync notifications count when user profile is active
  React.useEffect(() => {
    if (auth.user?.id) {
      appData.refreshAppData(auth.user.id);
    }
  }, [auth.user?.id, appData.refreshAppData]);

  // Detecta si la cuenta autenticada pertenece al personal (prestamista).
  // El backend decide: si no hay fila en ubii_staff, la app opera como
  // prestatario. Un 403 significa "no eres personal", no un error.
  useEffect(() => {
    let cancelled = false;

    const checkStaff = async () => {
      if (!auth.isAuthenticated || auth.isDemoMode) {
        setStaffMode(false);
        setStaffIdentity(null);
        return;
      }
      try {
        const identity = await staffService.getIdentity();
        if (!cancelled) {
          setStaffIdentity(identity);
          setStaffMode(true);
        }
      } catch (err: any) {
        if (!cancelled) {
          setStaffIdentity(null);
          setStaffMode(false);
        }
      }
    };

    void checkStaff();
    return () => {
      cancelled = true;
    };
  }, [auth.isAuthenticated, auth.isDemoMode]);

  if (auth.isInitializing) {
    return (
      <div
        className="min-h-screen bg-ubii-ground text-ubii-ink flex flex-col items-center justify-center gap-3"
        role="status"
        aria-live="polite"
      >
        <UbiiMark className="w-10 h-10 text-ubii-accent" />
        <p className="text-body font-semibold">Cargando Ubii…</p>
      </div>
    );
  }

  if (!auth.isAuthenticated) {
    return <AuthScreen onSuccess={auth.handleAuthSuccess} onExploreDemo={auth.handleExploreDemo} />;
  }

  const toast = (
    <ToastNotice message={appData.notificationMsg} onDismiss={() => appData.setNotificationMsg(null)} />
  );

  // --- Contexto de prestamista -------------------------------------------
  if (staffMode) {
    // Permisos efectivos del personal (los del rol mas las excepciones por
    // persona). La UI se dibuja con lo que la persona PUEDE hacer: un
    // oficial de KYC ve la mesa de control y nada mas.
    const staffPermissions = staffIdentity?.permissions ?? [];
    const canOperatePortfolio = staffPermissions.includes(StaffPermission.STAFF_PORTFOLIO);
    const canOpenBackoffice =
      staffPermissions.includes(StaffPermission.KYC_PENDING_READ) ||
      staffPermissions.includes(StaffPermission.PAYMENTS_PENDING_READ) ||
      staffPermissions.includes(StaffPermission.STAFF_MANAGE) ||
      staffPermissions.includes(StaffPermission.GAMIFICATION_MANAGE);

    const openBackoffice = () => appData.setIsAdminBackofficeOpen(true);

    // Quien no opera cartera (por ejemplo, el oficial de KYC) no ve las
    // pestañas de prestamos: solo la mesa de control.
    const navItems: NavItem[] = [
      ...(canOperatePortfolio
        ? [
            {
              id: 'staffHome',
              label: 'Cartera',
              icon: Briefcase,
              active: staffTab === 'staffHome',
              onClick: () => setStaffTab('staffHome'),
            },
            {
              id: 'portfolio',
              label: 'Cobrar',
              icon: Banknote,
              active: staffTab === 'portfolio',
              onClick: () => setStaffTab('portfolio'),
            },
            {
              id: 'delinquency',
              label: 'Mora',
              icon: AlertTriangle,
              active: staffTab === 'delinquency',
              onClick: () => setStaffTab('delinquency'),
            },
          ]
        : []),
      ...(canOpenBackoffice
        ? [
            {
              id: 'backoffice',
              label: 'Mesa',
              icon: ShieldCheck,
              active: appData.isAdminBackofficeOpen,
              onClick: openBackoffice,
            },
          ]
        : []),
    ];

    return (
      <AppShell
        sidebar={<AppSidebar items={navItems} bcvRate={appData.bcvRate} onLogout={auth.handleLogout} />}
        tabBar={<AppTabBar items={navItems} onLogout={auth.handleLogout} />}
        toast={toast}
      >
        {canOperatePortfolio && (staffTab === 'staffHome' || staffTab === 'portfolio') && (
          <StaffPortfolioView
            onToast={appData.showToast}
            onOpenCollection={(loan) => setCollectionLoan(loan)}
          />
        )}

        {canOperatePortfolio && staffTab === 'borrowers' && (
          <StaffHomeView
            onNavigateTab={(t) => setStaffTab(t as StaffTab)}
            onToast={appData.showToast}
          />
        )}

        {canOperatePortfolio && staffTab === 'delinquency' && (
          <StaffPortfolioView
            onToast={appData.showToast}
            onOpenCollection={(loan) => setCollectionLoan(loan)}
          />
        )}

        {!canOperatePortfolio && (
          <StaffDeskHome
            fullName={staffIdentity?.fullName || ''}
            role={staffIdentity?.role || ''}
            canOpenBackoffice={canOpenBackoffice}
            onOpenBackoffice={openBackoffice}
          />
        )}

        <StaffCollectionModal
          isOpen={!!collectionLoan}
          onClose={() => setCollectionLoan(null)}
          loan={collectionLoan}
          onToast={appData.showToast}
          onCompleted={() => setCollectionLoan(null)}
        />

        <AdminBackofficeModal
          isOpen={appData.isAdminBackofficeOpen}
          onClose={() => appData.setIsAdminBackofficeOpen(false)}
          onActionComplete={() => {
            appData.refreshAppData();
          }}
          reviewerId={staffIdentity?.id || auth.user.authUserId || auth.user.id}
          reviewerName={staffIdentity?.fullName || auth.user.name}
          permissions={staffPermissions}
        />
      </AppShell>
    );
  }

  // --- Contexto de prestatario (sin cambios) -----------------------------
  if (!auth.isDemoMode && (auth.user.kycStatus === 'pending_review' || auth.user.kycStatus === 'rejected')) {
    return (
      <KycPendingScreen
        user={auth.user}
        onKycApproved={() => {
          auth.setUser((prev) => ({ ...prev, kycStatus: 'approved' }));
          appData.showToast(
            `Identidad aprobada por la mesa de control. Tu línea Semilla (${formatUSD(50)}) está activa.`
          );
        }}
        onResubmitKyc={() => {
          if (auth.user.authUserId) auth.loadSupabaseUserData(auth.user.authUserId);
        }}
        onLogout={auth.handleLogout}
      />
    );
  }

  const navItems: NavItem[] = [
    { id: 'home', label: 'Inicio', icon: Home, active: currentTab === 'home', onClick: () => setCurrentTab('home') },
    { id: 'loans', label: 'Créditos', icon: Landmark, active: currentTab === 'loans', onClick: () => setCurrentTab('loans') },
    { id: 'history', label: 'Actividad', icon: History, active: currentTab === 'history', onClick: () => setCurrentTab('history') },
    { id: 'profile', label: 'Perfil', icon: User, active: currentTab === 'profile', onClick: () => setCurrentTab('profile') },
  ];

  return (
    <AppShell
      sidebar={<AppSidebar items={navItems} bcvRate={appData.bcvRate} onLogout={auth.handleLogout} />}
      tabBar={<AppTabBar items={navItems} />}
      toast={toast}
    >
      {currentTab === 'home' && (
        <HomeView
          user={auth.user}
          isDemoMode={auth.isDemoMode}
          activeLoan={loans.activeLoan}
          transactions={transfers.transactions}
          loans={loans}
          transfers={transfers}
          appData={appData}
          onLogout={auth.handleLogout}
          onNavigateTab={setCurrentTab}
        />
      )}

      {currentTab === 'loans' && (
        <LoansView
          activeLoan={loans.activeLoan}
          onPayNextInstallment={() => loans.setIsPaymentOpen(true)}
        />
      )}

      {currentTab === 'history' && <HistoryView transactions={transfers.transactions} />}

      {currentTab === 'profile' && (
        <ProfileView
          user={auth.user}
          isDemoMode={auth.isDemoMode}
          onOpenAdminBackoffice={() => appData.setIsAdminBackofficeOpen(true)}
          onLogout={auth.handleLogout}
        />
      )}

      <AppModals user={auth.user} loans={loans} transfers={transfers} appData={appData} />
    </AppShell>
  );
}

/**
 * Shell de la aplicacion: barra lateral fija en escritorio, barra inferior de
 * borde a borde en movil y un unico `<main>` al que salta el enlace de salto.
 */
function AppShell({
  sidebar,
  tabBar,
  toast,
  children,
}: {
  sidebar: React.ReactNode;
  tabBar: React.ReactNode;
  toast: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-ubii-ground text-ubii-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:px-4 focus:py-2.5 focus:rounded-md focus:bg-ubii-surface focus:border focus:border-ubii-border focus:text-ubii-accent focus:font-semibold"
      >
        Saltar al contenido
      </a>
      {sidebar}
      {toast}
      <div className="md:pl-[232px]">
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[480px] md:max-w-4xl md:px-6 pb-safe md:pb-10"
        >
          {children}
        </main>
      </div>
      {tabBar}
    </div>
  );
}

/**
 * Aviso superior accesible: region viva cortés, sin rebote y sin emoji.
 * El contenedor existe siempre para que los lectores anuncien el cambio.
 *
 * En movil el aviso va en el flujo, encima del contenido: flotante tapaba la
 * cabecera. En escritorio sigue fijo, junto a la barra lateral.
 */
function ToastNotice({ message, onDismiss }: { message: string | null; onDismiss: () => void }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-none z-50 md:fixed md:top-3 md:left-[248px] md:right-auto md:w-[420px] ${
        message ? 'px-4 pt-3 md:px-0 md:pt-0' : ''
      }`}
    >
      {message && (
        <div className="pointer-events-auto flex items-start gap-2.5 p-3 rounded-md bg-ubii-surface border border-ubii-border shadow-overlay">
          <CheckCircle2 className="w-5 h-5 text-ubii-ok shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
          <p className="flex-1 text-body text-ubii-ink">{message}</p>
          <button type="button" onClick={onDismiss} className="ubii-icon-btn -m-2 shrink-0" aria-label="Cerrar aviso">
            <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Pantalla de un miembro de mesa que NO opera cartera (por ejemplo, el
 * oficial de KYC): su puesto de trabajo es la mesa de control, no la
 * cartera. Sin este bloque veria pestanas que el backend le va a negar.
 */
function StaffDeskHome({
  fullName,
  role,
  canOpenBackoffice,
  onOpenBackoffice,
}: {
  fullName: string;
  role: string;
  canOpenBackoffice?: boolean;
  onOpenBackoffice?: () => void;
}) {
  return (
    <section className="px-4 py-6 md:px-0 md:py-10">
      <div className="ubii-card p-6 max-w-xl">
        <h1 className="text-h1 text-ubii-ink">{fullName || 'Personal'}</h1>
        <p className="mt-1 text-body text-ubii-muted">{STAFF_ROLE_LABELS[role] || role}</p>
        <p className="mt-4 text-body text-ubii-ink">
          Tu puesto de trabajo es la mesa de control: verificación de identidad, conciliación de pagos y
          permisos del equipo.
        </p>
        {canOpenBackoffice && onOpenBackoffice && (
          <button type="button" onClick={onOpenBackoffice} className="ubii-btn-primary mt-6 w-full sm:w-auto">
            <ShieldCheck className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            <span>Abrir mesa de control</span>
          </button>
        )}
      </div>
    </section>
  );
}

export default App;
