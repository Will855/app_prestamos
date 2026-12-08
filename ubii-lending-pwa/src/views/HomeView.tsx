import React from 'react';
import { Header } from '../components/Header';
import { CreditLedger } from '../components/CreditLedger';
import { GamificationBar } from '../components/GamificationBar';
import { QuickActions } from '../components/QuickActions';
import { ActiveLoanCard } from '../components/ActiveLoanCard';
import { UserCreditProfile, ActiveLoan, Transaction } from '../types';
import { NavTab } from '../components/navigation/AppNav';
import { ArrowDownLeft, ArrowUpRight, Trophy, Send } from 'lucide-react';
import { useUbiiLoans, useUbiiTransfers, useUbiiAppData } from '../hooks';
import { formatUSD } from '../utils/format';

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

const txIcon = (tx: Transaction) => {
  if (tx.type === 'disbursement' || tx.type === 'transfer_received') {
    return <ArrowDownLeft className="w-4 h-4 text-ubii-ok" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (tx.type === 'level_up') {
    return <Trophy className="w-4 h-4 text-ubii-brass" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (tx.type === 'transfer_sent') {
    return <Send className="w-4 h-4 text-ubii-accent" strokeWidth={1.75} aria-hidden="true" />;
  }
  return <ArrowUpRight className="w-4 h-4 text-ubii-ink" strokeWidth={1.75} aria-hidden="true" />;
};

export function HomeView({
  user,
  activeLoan,
  transactions,
  loans,
  transfers,
  appData,
  onLogout,
  onNavigateTab,
}: HomeViewProps) {
  const recent = transactions.slice(0, 3);

  return (
    <section className="pb-6">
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

      {/*
        `min-w-0` en cada hijo del grid: sin el, el ancho minimo automatico
        (`min-width: auto`) de los items de grid impide que la columna encoja
        por debajo del contenido y la pagina se desborda en movil.
      */}
      <div className="px-4 md:px-0 pt-4 md:pt-6 grid gap-4 md:gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-4 min-w-0">
          <CreditLedger
            user={user}
            onRequestLoan={() => loans.setIsSimulatorOpen(true)}
            currencyMode={appData.currencyMode}
            bcvRate={appData.bcvRate}
          />

          <GamificationBar user={user} onOpenRoadmap={() => appData.setIsRoadmapOpen(true)} />
        </div>

        <div className="lg:col-span-5 min-w-0">
          <ActiveLoanCard
            loan={activeLoan}
            onPayNextInstallment={() => loans.setIsPaymentOpen(true)}
            onViewLoanDetails={() => onNavigateTab('loans')}
          />
        </div>

        <div className="lg:col-span-12 min-w-0">
          <QuickActions
            onRequestLoan={() => loans.setIsSimulatorOpen(true)}
            onPayInstallment={() => loans.setIsPaymentOpen(true)}
            onOpenP2P={() => transfers.setIsP2POpen(true)}
            onOpenReceive={() => transfers.setIsReceiveOpen(true)}
            onOpenBinancePay={() => transfers.setIsBinancePayOpen(true)}
            onOpenSimulator={() => loans.setIsSimulatorOpen(true)}
          />
        </div>

        <section aria-labelledby="recent-activity-title" className="lg:col-span-7 min-w-0">
          <div className="flex items-center justify-between gap-3 mb-3">
            <h2 id="recent-activity-title" className="text-h2 text-ubii-ink">
              Actividad reciente
            </h2>
            <button type="button" onClick={() => onNavigateTab('history')} className="ubii-btn-ghost -mr-3">
              Ver todo
            </button>
          </div>

          {recent.length === 0 ? (
            <div className="ubii-card p-4">
              <p className="text-body text-ubii-ink">Sin movimientos recientes.</p>
              <p className="text-meta text-ubii-muted mt-0.5">
                Aquí verás tus desembolsos, pagos y transferencias.
              </p>
              <button type="button" onClick={() => loans.setIsSimulatorOpen(true)} className="ubii-btn-secondary mt-3">
                Solicitar desembolso
              </button>
            </div>
          ) : (
            <ul className="ubii-card divide-y divide-ubii-border">
              {recent.map((tx) => (
                <li key={tx.id} className="p-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-sm bg-ubii-inset flex items-center justify-center shrink-0">
                      {txIcon(tx)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-body font-semibold text-ubii-ink truncate">{tx.title}</p>
                      <p className="text-meta text-ubii-muted truncate">{tx.description}</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`text-body font-semibold ubii-num ${
                        tx.positive ? 'text-ubii-ok' : 'text-ubii-ink'
                      }`}
                    >
                      {tx.positive ? '+' : '-'}
                      {formatUSD(tx.amount)}
                    </p>
                    <p className="text-meta text-ubii-muted">{tx.date}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <footer className="lg:col-span-5 min-w-0 text-meta text-ubii-muted space-y-1.5 lg:border-t lg:border-ubii-border lg:pt-4">
          <p className="font-semibold text-ubii-ink">Marco regulatorio</p>
          <p>
            Operaciones de crédito regidas por la normativa prudencial de la Superintendencia de las
            Instituciones del Sector Bancario (SUDEBAN).
          </p>
          <p>La tasa de cambio bimonetaria es la publicada por el Banco Central de Venezuela (BCV).</p>
        </footer>
      </div>
    </section>
  );
}
