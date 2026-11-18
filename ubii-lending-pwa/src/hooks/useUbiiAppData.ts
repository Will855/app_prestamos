import { useState, useCallback, useEffect } from 'react';
import { apiService } from '../services/apiService';

export function useUbiiAppData(userId?: string) {
  const [currencyMode, setCurrencyMode] = useState<'USD' | 'VES'>('USD');
  const [bcvRate, setBcvRate] = useState<number>(896.12);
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
        const notifData = await apiService.getNotifications(targetUserId);
        setUnreadCount(notifData.unreadCount || 0);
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
