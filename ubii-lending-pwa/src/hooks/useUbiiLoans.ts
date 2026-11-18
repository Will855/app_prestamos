import { useState, useCallback } from 'react';
import { ActiveLoan, UserCreditProfile, Transaction } from '../types';
import { authService } from '../services/authService';
import { apiService } from '../services/apiService';

interface UseUbiiLoansProps {
  user: UserCreditProfile;
  setUser?: React.Dispatch<React.SetStateAction<UserCreditProfile>>;
  isDemoMode?: boolean;
  onToast?: (msg: string) => void;
  onAddTransaction?: (tx: Transaction) => void;
  reloadUserData?: () => Promise<void> | void;
}

export function useUbiiLoans({
  user,
  onToast,
  reloadUserData,
}: UseUbiiLoansProps) {
  const [activeLoan, setActiveLoan] = useState<ActiveLoan | null>(null);
  const [isSimulatorOpen, setIsSimulatorOpen] = useState(false);
  const [isPaymentOpen, setIsPaymentOpen] = useState(false);
  const [isCelebrationOpen, setIsCelebrationOpen] = useState(false);
  const [celebrationDetails, setCelebrationDetails] = useState({
    name: 'Nivel 2: Plata',
    limit: 150.00,
  });

  const handleApplyLoan = useCallback(async (amount: number, termWeeks: number, bankAccountId?: string) => {
    if (!user.id) {
      const err = new Error('No se detectó una sesión de usuario válida.');
      alert(err.message);
      throw err;
    }

    try {
      const result = await apiService.requestLoan({
        profileId: user.id,
        amount,
        termWeeks,
        bankAccountId,
      });

      if (user.authUserId) {
        await reloadUserData?.();
      }
      setIsSimulatorOpen(false);
      onToast?.(
        `🎉 ¡Desembolso de $${amount.toFixed(2)} liquidado con éxito a tu cuenta bancaria! (Ref: ${result?.disbursementRef || 'TRANSF-OK'})`
      );
    } catch (err: any) {
      alert(err.message || 'Error al procesar la solicitud de crédito.');
      throw err;
    }
  }, [user.id, user.authUserId, reloadUserData, onToast]);

  const handleConfirmPayment = useCallback(async (
    reference: string,
    method: string = 'pago_movil',
    bank: string = 'Banesco Banco Universal',
    payerPhone?: string,
    receiptFile?: File | null
  ) => {
    if (!activeLoan) return;

    // Find first unpaid installment that is not already in review
    const pendingInstallment = activeLoan.installments.find(
      (i) => i.status !== 'paid' && i.status !== 'pending_review'
    ) || activeLoan.installments.find((i) => i.status !== 'paid');

    if (!pendingInstallment) {
      throw new Error('No hay cuotas pendientes para amortizar.');
    }

    if (pendingInstallment.status === 'pending_review') {
      throw new Error('Esta cuota ya tiene un comprobante reportado en proceso de verificación.');
    }

    if (!user.id) {
      throw new Error('Sesión de usuario no válida.');
    }

    // Call real reportPayment endpoint/service
    const result = await authService.reportPayment({
      loanId: activeLoan.id,
      installmentId: pendingInstallment.id,
      referenceNumber: reference,
      bankOrigin: bank,
      amount: pendingInstallment.amount,
      paymentMethod: method,
      payerPhone: payerPhone || user.phone,
      receiptFile,
    });

    // Optimistically update installment status to pending_review for immediate UI feedback
    setActiveLoan((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        installments: prev.installments.map((inst) =>
          inst.id === pendingInstallment.id
            ? { ...inst, status: 'pending_review' as const }
            : inst
        ),
      };
    });

    // Refresh official server state
    if (user.authUserId) {
      await reloadUserData?.();
    }

    setIsPaymentOpen(false);
    onToast?.(`✅ Pago reportado (Ref: ${reference}). En verificación por el equipo de conciliación bancaria.`);

    // If result indicated immediate approval/level-up
    if (result && result.levelUp) {
      const tierNamesMap: Record<string, string> = {
        plata: 'Nivel 2: Crecimiento (Plata)',
        oro: 'Nivel 3: Consolidación (Oro)',
        platino: 'Nivel 4: Líder (Platino)',
      };
      setCelebrationDetails({
        name: tierNamesMap[result.newTier] || `Nivel ${String(result.newTier).toUpperCase()}`,
        limit: Number(result.newLimit || 150),
      });
      setIsCelebrationOpen(true);
    }
  }, [activeLoan, user.id, user.authUserId, user.phone, reloadUserData, onToast]);

  return {
    activeLoan,
    setActiveLoan,
    isSimulatorOpen,
    setIsSimulatorOpen,
    isPaymentOpen,
    setIsPaymentOpen,
    isCelebrationOpen,
    setIsCelebrationOpen,
    celebrationDetails,
    setCelebrationDetails,
    handleApplyLoan,
    handleConfirmPayment,
  };
}
