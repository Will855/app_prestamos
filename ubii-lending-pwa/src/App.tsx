import React, { useState } from 'react';
import { BottomNav, NavTab } from './components/BottomNav';
import { AuthScreen } from './components/AuthScreen';
import { KycPendingScreen } from './components/KycPendingScreen';
import { HomeView, LoansView, HistoryView, ProfileView, AppModals } from './views';
import { useUbiiAuth, useUbiiLoans, useUbiiTransfers, useUbiiAppData } from './hooks';
import { Zap } from 'lucide-react';

export function App() {
  const [currentTab, setCurrentTab] = useState<NavTab>('home');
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
        onAdminActionComplete={() => {
          if (auth.user.authUserId) auth.loadSupabaseUserData(auth.user.authUserId);
          appData.refreshAppData();
        }}
      />
    </div>
  );
}

export default App;
