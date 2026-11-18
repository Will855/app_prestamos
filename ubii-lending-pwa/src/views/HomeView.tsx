import React from 'react';
import { Header } from '../components/Header';
import { HeroCreditCard } from '../components/HeroCreditCard';
import { GamificationBar } from '../components/GamificationBar';
import { QuickActions } from '../components/QuickActions';
import { ActiveLoanCard } from '../components/ActiveLoanCard';
import { UserCreditProfile, ActiveLoan, Transaction } from '../types';
import { NavTab } from '../components/BottomNav';
import { ArrowDownLeft, ArrowUpRight, Trophy, Scale, Send } from 'lucide-react';
import { useUbiiLoans, useUbiiTransfers, useUbiiAppData } from '../hooks';

interface HomeViewProps {
  user: UserCreditProfile;
  isDemoMode: boolean;
  activeLoan: ActiveLoan | null;
  transactions: Transaction[];
  loans: ReturnType<typeof useUbiiLoans>;
  transfers: ReturnType<typeof useUbiiTransfers>;
  appData: ReturnType<typeof useUbiiAppData>;
  onLogout: () => void;
  onNavigateTab: (tab: NavTab) => void;
}

export function HomeView({
  user,
  isDemoMode,
  activeLoan,
  transactions,
  loans,
  transfers,
  appData,
  onLogout,
  onNavigateTab,
}: HomeViewProps) {
  return (
    <main className="animate-fade-in pb-20">
      <Header
        user={user}
        currencyMode={appData.currencyMode}
        onToggleCurrencyMode={appData.toggleCurrencyMode}
        bcvRate={appData.bcvRate}
        unreadNotificationsCount={appData.unreadCount}
        onOpenNotifications={() => appData.setIsNotificationsOpen(true)}
        onOpenRoadmap={() => appData.setIsRoadmapOpen(true)}
        onOpenAdminBackoffice={() => appData.setIsAdminBackofficeOpen(true)}
        onLogout={onLogout}
      />

      <HeroCreditCard
        user={user}
        onRequestLoan={() => loans.setIsSimulatorOpen(true)}
        currencyMode={appData.currencyMode}
        bcvRate={appData.bcvRate}
      />

      <GamificationBar
        user={user}
        onOpenRoadmap={() => appData.setIsRoadmapOpen(true)}
      />

      <QuickActions
        onRequestLoan={() => loans.setIsSimulatorOpen(true)}
        onPayInstallment={() => loans.setIsPaymentOpen(true)}
        onOpenP2P={() => transfers.setIsP2POpen(true)}
        onOpenReceive={() => transfers.setIsReceiveOpen(true)}
        onOpenBinancePay={() => transfers.setIsBinancePayOpen(true)}
        onOpenSimulator={() => loans.setIsSimulatorOpen(true)}
      />

      <ActiveLoanCard
        loan={activeLoan}
        onPayNextInstallment={() => loans.setIsPaymentOpen(true)}
        onViewLoanDetails={() => onNavigateTab('loans')}
      />

      {/* Recent Activity Mini List */}
      <section className="px-5 mt-5 mb-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">Actividad Reciente</h2>
          <button
            onClick={() => onNavigateTab('history')}
            className="text-xs font-semibold text-ubii-cyan hover:underline"
          >
            Ver todo
          </button>
        </div>

        <div className="space-y-2">
          {transactions.length === 0 ? (
            <div className="p-4 rounded-2xl bg-ubii-card border border-ubii-border text-center text-xs text-slate-400">
              Sin movimientos recientes. ¡Usa tu cupo disponible para comenzar!
            </div>
          ) : (
            transactions.slice(0, 3).map((tx) => (
              <div
                key={tx.id}
                className="p-3.5 rounded-2xl bg-ubii-card border border-ubii-border flex items-center justify-between text-xs"
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                      tx.type === 'disbursement' || tx.type === 'transfer_received'
                        ? 'bg-ubii-emerald/20 text-ubii-emerald'
                        : tx.type === 'level_up'
                        ? 'bg-amber-500/20 text-amber-400'
                        : tx.type === 'transfer_sent'
                        ? 'bg-ubii-cyan/20 text-ubii-cyan'
                        : 'bg-ubii-purple/20 text-ubii-purpleLight'
                    }`}
                  >
                    {tx.type === 'disbursement' || tx.type === 'transfer_received' ? (
                      <ArrowDownLeft className="w-4 h-4" />
                    ) : tx.type === 'level_up' ? (
                      <Trophy className="w-4 h-4" />
                    ) : tx.type === 'transfer_sent' ? (
                      <Send className="w-3.5 h-3.5" />
                    ) : (
                      <ArrowUpRight className="w-4 h-4" />
                    )}
                  </div>
                  <div>
                    <span className="font-bold text-white block">{tx.title}</span>
                    <span className="text-[11px] text-slate-400">{tx.description}</span>
                  </div>
                </div>
                <div className="text-right">
                  <span
                    className={`font-bold block ${
                      tx.positive ? 'text-ubii-emerald' : 'text-slate-200'
                    }`}
                  >
                    {tx.positive ? '+' : '-'}${Number(tx.amount).toFixed(2)}
                  </span>
                  <span className="text-[10px] text-slate-500">{tx.date}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Venezuelan Regulatory & SUDEBAN Compliance Footer */}
      <footer className="px-5 py-4 mx-5 rounded-2xl bg-ubii-cardElevated/50 border border-white/5 text-[10px] text-slate-500 space-y-1.5 text-center">
        <div className="flex items-center justify-center gap-1.5 text-slate-400 font-semibold">
          <Scale className="w-3.5 h-3.5 text-ubii-cyan" />
          <span>Marco Legal y Regulatorio Venezolano</span>
        </div>
        <p>
          Operaciones de crédito regidas por la normativa prudencial de la <strong>Superintendencia de las Instituciones del Sector Bancario (SUDEBAN)</strong>.
        </p>
        <p>
          Tasa de cambio bimonetaria fijada según las publicaciones oficiales del <strong>Banco Central de Venezuela (BCV)</strong>.
        </p>
      </footer>
    </main>
  );
}
