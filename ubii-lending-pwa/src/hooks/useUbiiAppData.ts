import { useState, useCallback, useEffect } from 'react';
import { apiService } from '../services/apiService';
import type { PaymentDestination } from '../components/PaymentModal';

export function useUbiiAppData(userId?: string) {
  const [currencyMode, setCurrencyMode] = useState<'USD' | 'VES'>('USD');
  const [bcvRate, setBcvRate] = useState<number>(896.12);
  const [paymentDestination, setPaymentDestination] = useState<PaymentDestination | null>(null);
  const [unreadCount, setUnreadCount] = useState<number>(0);

  // App-level dialog & drawer state
  const [isRoadmapOpen, setIsRoadmapOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isAdminBackofficeOpen, setIsAdminBackofficeOpen] = useState(false);
  const [notificationMsg, setNotificationMsg] = useState<string | null>(null);

  // Helper: Toast banner
  const showToast = useCallback((msg: string) => {
    setNotificationMsg(msg);
    setTimeout(() => {
      setNotificationMsg((current) => (current === msg ? null : current));
    }, 4000);
  }, []);

  // Fetch BCV Rate and Notifications count
  const refreshAppData = useCallback(async (overrideUserId?: string) => {
    try {
      const bcvData = await apiService.getBcvRate();
      if (bcvData && bcvData.rate) {
        setBcvRate(bcvData.rate);
      }
      const targetUserId = overrideUserId || userId;
      if (targetUserId) {
        const [notifData, dest] = await Promise.all([
          apiService.getNotifications(targetUserId),
          apiService.getPaymentDestination().catch(() => null),
        ]);
        setUnreadCount(notifData.unreadCount || 0);
        setPaymentDestination(dest);
      }
    } catch (e) {
      console.warn('Error refreshing app BCV/notifs:', e);
    }
  }, [userId]);

  // Load BCV rate on mount
  useEffect(() => {
    refreshAppData();
  }, [refreshAppData]);

  const toggleCurrencyMode = useCallback(() => {
    setCurrencyMode((m) => (m === 'USD' ? 'VES' : 'USD'));
  }, []);

  return {
    currencyMode,
    setCurrencyMode,
    toggleCurrencyMode,
    bcvRate,
    setBcvRate,
    paymentDestination,
    unreadCount,
    setUnreadCount,
    isRoadmapOpen,
    setIsRoadmapOpen,
    isNotificationsOpen,
    setIsNotificationsOpen,
    isAdminBackofficeOpen,
    setIsAdminBackofficeOpen,
    notificationMsg,
    setNotificationMsg,
    showToast,
    refreshAppData,
  };
}
