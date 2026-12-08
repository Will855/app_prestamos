import { useState, useCallback } from 'react';
import { Transaction, UserCreditProfile } from '../types';
import { formatUSD } from '../utils/format';

interface UseUbiiTransfersProps {
  user: UserCreditProfile;
  setUser: React.Dispatch<React.SetStateAction<UserCreditProfile>>;
  onToast?: (msg: string) => void;
  reloadUserData?: () => void;
}

export function useUbiiTransfers({
  setUser,
  onToast,
  reloadUserData,
}: UseUbiiTransfersProps) {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [isP2POpen, setIsP2POpen] = useState(false);
  const [isReceiveOpen, setIsReceiveOpen] = useState(false);
  const [isBinancePayOpen, setIsBinancePayOpen] = useState(false);

  const addTransaction = useCallback((tx: Transaction) => {
    setTransactions((prev) => [tx, ...prev]);
  }, []);

  const handleP2pSuccess = useCallback((amount: number, recipientName: string) => {
    setUser((prev) => ({
      ...prev,
      walletBalance: Math.max(0, (prev.walletBalance ?? 0) - amount),
    }));

    setTransactions((prev) => [
      {
        id: `tx-${Date.now()}`,
        type: 'transfer_sent',
        title: `Envío P2P a ${recipientName}`,
        description: 'Transferencia inmediata de cupo',
        date: 'Recién procesado',
        amount: amount,
        positive: false,
      },
      ...prev,
    ]);

    setIsP2POpen(false);
    onToast?.(`Enviaste ${formatUSD(amount)} USD a ${recipientName}.`);
    reloadUserData?.();
  }, [setUser, onToast, reloadUserData]);

  const handleBinancePaySuccess = useCallback((orderId: string, amount: number) => {
    setIsBinancePayOpen(false);
    onToast?.(`Pago de Binance Pay conciliado (${formatUSD(amount)} USDT).`);
    reloadUserData?.();
  }, [onToast, reloadUserData]);

  return {
    transactions,
    setTransactions,
    addTransaction,
    isP2POpen,
    setIsP2POpen,
    isReceiveOpen,
    setIsReceiveOpen,
    isBinancePayOpen,
    setIsBinancePayOpen,
    handleP2pSuccess,
    handleBinancePaySuccess,
  };
}
