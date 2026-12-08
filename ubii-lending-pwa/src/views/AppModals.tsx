import React from 'react';
import { LoanSimulatorModal } from '../components/LoanSimulatorModal';
import { PaymentModal } from '../components/PaymentModal';
import { LevelRoadmapModal } from '../components/LevelRoadmapModal';
import { LevelUpCelebration } from '../components/LevelUpCelebration';
import { P2PTransferModal } from '../components/P2PTransferModal';
import { ReceivePaymentModal } from '../components/ReceivePaymentModal';
import { BinancePayModal } from '../components/BinancePayModal';
import { NotificationsDrawer } from '../components/NotificationsDrawer';
import { AdminBackofficeModal } from '../components/AdminBackofficeModal';
import { UserCreditProfile, Mission } from '../types';
import { useUbiiLoans, useUbiiTransfers, useUbiiAppData } from '../hooks';

const DEFAULT_MISSIONS: Mission[] = [
  { id: 'm1', title: 'Puntualidad de Acero', description: 'Paga tu cuota antes de la fecha límite', points: 25, completed: false, tag: 'Semanal' },
  { id: 'm2', title: 'Identidad Verificada', description: 'Validación de cédula y datos oficiales', points: 50, completed: true, tag: 'Perfil' },
  { id: 'm3', title: 'Racha de 3 Préstamos', description: 'Liquida 3 cuotas puntuales para llegar a Plata', points: 100, completed: false, tag: 'Especial' },
];

interface AppModalsProps {
  user: UserCreditProfile;
  loans: ReturnType<typeof useUbiiLoans>;
  transfers: ReturnType<typeof useUbiiTransfers>;
  appData: ReturnType<typeof useUbiiAppData>;
  missions?: Mission[];
  onAdminActionComplete: () => void;
}

export function AppModals({
  user,
  loans,
  transfers,
  appData,
  missions = DEFAULT_MISSIONS,
  onAdminActionComplete,
}: AppModalsProps) {
  const pendingInstallment = loans.activeLoan?.installments.find((i) => i.status !== 'paid') || null;

  return (
    <>
      <LoanSimulatorModal
        isOpen={loans.isSimulatorOpen}
        onClose={() => loans.setIsSimulatorOpen(false)}
        user={user}
        onSubmitLoan={loans.handleApplyLoan}
      />

      <PaymentModal
        isOpen={loans.isPaymentOpen}
        onClose={() => loans.setIsPaymentOpen(false)}
        installment={pendingInstallment}
        bcvRate={appData.bcvRate}
        paymentDestination={appData.paymentDestination}
        onConfirmPayment={loans.handleConfirmPayment}
        onOpenBinancePay={() => transfers.setIsBinancePayOpen(true)}
      />

      <LevelRoadmapModal
        isOpen={appData.isRoadmapOpen}
        onClose={() => appData.setIsRoadmapOpen(false)}
        user={user}
        missions={missions}
      />

      <LevelUpCelebration
        isOpen={loans.isCelebrationOpen}
        onClose={() => loans.setIsCelebrationOpen(false)}
        newTierName={loans.celebrationDetails.name}
        newLimit={loans.celebrationDetails.limit}
      />

      <P2PTransferModal
        isOpen={transfers.isP2POpen}
        onClose={() => transfers.setIsP2POpen(false)}
        user={user}
        bcvRate={appData.bcvRate}
        onTransferSuccess={transfers.handleP2pSuccess}
      />

      <ReceivePaymentModal
        isOpen={transfers.isReceiveOpen}
        onClose={() => transfers.setIsReceiveOpen(false)}
        user={user}
        bcvRate={appData.bcvRate}
      />

      <BinancePayModal
        isOpen={transfers.isBinancePayOpen}
        onClose={() => transfers.setIsBinancePayOpen(false)}
        user={user}
        installment={pendingInstallment}
        onPaymentSuccess={transfers.handleBinancePaySuccess}
      />

      <NotificationsDrawer
        isOpen={appData.isNotificationsOpen}
        onClose={() => appData.setIsNotificationsOpen(false)}
        profileId={user.id}
        onNotificationsUpdated={appData.refreshAppData}
      />

      <AdminBackofficeModal
        isOpen={appData.isAdminBackofficeOpen}
        onClose={() => appData.setIsAdminBackofficeOpen(false)}
        onActionComplete={onAdminActionComplete}
        reviewerId={user.id}
        reviewerName={user.name}
      />
    </>
  );
}
