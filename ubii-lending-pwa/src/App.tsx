import React, { useState, useEffect } from 'react';
import { BottomNav, NavTab } from './components/BottomNav';
import { AuthScreen } from './components/AuthScreen';
import { KycPendingScreen } from './components/KycPendingScreen';
import { HomeView, LoansView, HistoryView, ProfileView, AppModals } from './views';
import { StaffHomeView } from './views/StaffHomeView';
import { StaffPortfolioView } from './views/StaffPortfolioView';
import { StaffCollectionModal } from './components/StaffCollectionModal';
import { AdminBackofficeModal } from './components/AdminBackofficeModal';
import { useUbiiAuth, useUbiiLoans, useUbiiTransfers, useUbiiAppData } from './hooks';
import { staffService, type StaffLoan } from './services/staffService';
import {
  Zap,
  Banknote as BanknoteIcon,
  AlertTriangle as AlertIcon,
  ShieldCheck,
  LogOut as LogOutIcon,
} from 'lucide-react';

type StaffTab = 'staffHome' | 'portfolio' | 'borrowers' | 'delinquency' | 'audit';

export function App() {
  const [currentTab, setCurrentTab] = useState<NavTab>('home');
  const [staffTab, setStaffTab] = useState<StaffTab>('staffHome');
  const [staffMode, setStaffMode] = useState(false);
  const [staffRole, setStaffRole] = useState<string | null>(null);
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
      setStaffRole(null);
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
        setStaffRole(null);
        return;
      }
      try {
        const identity = await staffService.getIdentity();
        if (!cancelled) {
          setStaffMode(true);
          setStaffRole(identity.role);
        }
      } catch (err: any) {
        if (!cancelled) {
          setStaffMode(false);
          setStaffRole(null);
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
      <div className="min-h-screen bg-[#0B0E14] text-white flex flex-col items-center justify-center">
        <div className="w-16 h-16 rounded-3xl bg-gradient-to-tr from-[#7B2CBF] to-[#00F0FF] flex items-center justify-center animate-pulse shadow-2xl shadow-[#7B2CBF]/40 mb-4">
          <Zap className="w-8 h-8 text-white fill-white" />
        </div>
        <p className="text-sm font-bold tracking-widest uppercase text-gray-400">Cargando Ubii...</p>
      </div>
    );
  }

  if (!auth.isAuthenticated) {
    return <AuthScreen onSuccess={auth.handleAuthSuccess} onExploreDemo={auth.handleExploreDemo} />;
  }

  // --- Contexto de prestamista -------------------------------------------
  if (staffMode) {
    return (
      <div className="min-h-screen bg-ubii-bg text-slate-100 max-w-md mx-auto relative pb-safe">
        {appData.notificationMsg && (
          <div className="fixed top-3 left-4 right-4 z-50 p-3.5 rounded-2xl bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black font-bold text-xs shadow-2xl flex items-center justify-between animate-bounce">
            <span>{appData.notificationMsg}</span>
            <button onClick={() => appData.setNotificationMsg(null)} className="p-1">✕</button>
          </div>
        )}

        {(staffTab === 'staffHome' || staffTab === 'portfolio') && (
          <StaffPortfolioView
            onToast={appData.showToast}
            onOpenCollection={(loan) => setCollectionLoan(loan)}
          />
        )}

        {staffTab === 'borrowers' && (
          <StaffHomeView
            onNavigateTab={(t) => setStaffTab(t as StaffTab)}
            onToast={appData.showToast}
          />
        )}

        {staffTab === 'delinquency' && (
          <StaffPortfolioView
            onToast={appData.showToast}
            onOpenCollection={(loan) => setCollectionLoan(loan)}
          />
        )}

        <StaffBottomNav
          currentTab={staffTab}
          onChangeTab={setStaffTab}
          canOpenBackoffice={staffRole === 'admin' || staffRole === 'supervisor' || staffRole === 'analyst'}
          onOpenBackoffice={() => appData.setIsAdminBackofficeOpen(true)}
          onLogout={auth.handleLogout}
        />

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
          onActionComplete={() => appData.refreshAppData()}
          reviewerId={auth.user.id}
          reviewerName={auth.user.name}
        />
      </div>
    );
  }

  // --- Contexto de prestatario (sin cambios) -----------------------------
  if (!auth.isDemoMode && (auth.user.kycStatus === 'pending_review' || auth.user.kycStatus === 'rejected')) {
    return (
      <KycPendingScreen
        user={auth.user}
        onKycApproved={() => {
          auth.setUser((prev) => ({ ...prev, kycStatus: 'approved' }));
          appData.showToast('🎉 ¡Identidad aprobada por la mesa de control! Tu línea Semilla ($50 USD) está activa.');
        }}
        onResubmitKyc={() => {
          if (auth.user.authUserId) auth.loadSupabaseUserData(auth.user.authUserId);
        }}
        onLogout={auth.handleLogout}
      />
    );
  }

  return (
    <div className="min-h-screen bg-ubii-bg text-slate-100 max-w-md mx-auto relative pb-safe">
      {appData.notificationMsg && (
        <div className="fixed top-3 left-4 right-4 z-50 p-3.5 rounded-2xl bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black font-bold text-xs shadow-2xl flex items-center justify-between animate-bounce">
          <span>{appData.notificationMsg}</span>
          <button onClick={() => appData.setNotificationMsg(null)} className="p-1">✕</button>
        </div>
      )}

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

      <BottomNav currentTab={currentTab} onChangeTab={setCurrentTab} />

      <AppModals
        user={auth.user}
        loans={loans}
        transfers={transfers}
        appData={appData}
      />
    </div>
  );
}

/**
 * Barra de navegacion del contexto de prestamista.
 */
function StaffBottomNav({
  currentTab,
  onChangeTab,
  canOpenBackoffice,
  onOpenBackoffice,
  onLogout,
}: {
  currentTab: StaffTab;
  onChangeTab: (tab: StaffTab) => void;
  canOpenBackoffice?: boolean;
  onOpenBackoffice?: () => void;
  onLogout: () => void;
}) {
  const tabs = [
    { id: 'staffHome' as StaffTab, label: 'Cartera', icon: Zap },
    { id: 'portfolio' as StaffTab, label: 'Cobrar', icon: BanknoteIcon },
    { id: 'delinquency' as StaffTab, label: 'Mora', icon: AlertIcon },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 max-w-md mx-auto">
      <div className="mx-4 mb-3 rounded-3xl glass-nav p-2 border border-white/10 shadow-2xl flex items-center justify-around">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = currentTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => onChangeTab(tab.id)}
              className={`flex-1 py-1.5 flex flex-col items-center justify-center rounded-2xl transition-all relative ${
                isActive ? 'text-ubii-cyan' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <div className="relative">
                <Icon className={`w-5 h-5 transition-transform ${isActive ? 'scale-110' : ''}`} />
                {isActive && (
                  <span className="w-1.5 h-1.5 bg-ubii-cyan rounded-full absolute -bottom-2 left-1/2 -translate-x-1/2 shadow-ubii-cyan" />
                )}
              </div>
              <span className={`text-[10px] font-semibold mt-2 ${isActive ? 'text-white' : ''}`}>
                {tab.label}
              </span>
            </button>
          );
        })}
        {canOpenBackoffice && onOpenBackoffice && (
          <button
            onClick={onOpenBackoffice}
            className="flex-1 py-1.5 flex flex-col items-center justify-center rounded-2xl text-slate-400 hover:text-ubii-cyan transition"
            title="Mesa de Control (KYC y Pagos)"
          >
            <ShieldCheck className="w-5 h-5" />
            <span className="text-[10px] font-semibold mt-2">Control</span>
          </button>
        )}
        <button
          onClick={onLogout}
          className="flex-1 py-1.5 flex flex-col items-center justify-center rounded-2xl text-slate-400 hover:text-rose-400 transition"
        >
          <LogOutIcon className="w-5 h-5" />
          <span className="text-[10px] font-semibold mt-2">Salir</span>
        </button>
      </div>
    </nav>
  );
}

export default App;
