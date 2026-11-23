import React, { useState, useEffect, useCallback } from 'react';
import { X, Bell, CheckCheck, RefreshCw, CreditCard, ShieldCheck, Zap, ArrowDownLeft, Clock } from 'lucide-react';
import { apiService, InAppNotification } from '../services/apiService';

interface NotificationsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  profileId?: string;
  onNotificationsUpdated?: () => void;
}

export const NotificationsDrawer: React.FC<NotificationsDrawerProps> = ({
  isOpen,
  onClose,
  profileId,
  onNotificationsUpdated,
}) => {

  const [activeFilter, setActiveFilter] = useState<'all' | 'payments' | 'loans' | 'security'>('all');
  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const loadNotifications = useCallback(async () => {
    if (!profileId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const data = await apiService.getNotifications(profileId, activeFilter);
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
    } catch (e) {
      console.warn('Error loading notifications:', e);
    } finally {
      setIsLoading(false);
    }
  }, [profileId, activeFilter]);

  useEffect(() => {
    if (!isOpen) return;    
    loadNotifications();
  }, [loadNotifications]);

  const handleMarkAsRead = async (id: string) => {
    await apiService.markNotificationRead(id, profileId);
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
    setUnreadCount((c) => Math.max(0, c - 1));
    if (onNotificationsUpdated) onNotificationsUpdated();
  };

  const handleMarkAllRead = async () => {
    if (!profileId) return;
    await apiService.markAllNotificationsRead(profileId);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnreadCount(0);
    if (onNotificationsUpdated) onNotificationsUpdated();
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'payments':
        return <CreditCard className="w-4 h-4 text-ubii-emerald" />;
      case 'loans':
        return <ArrowDownLeft className="w-4 h-4 text-ubii-cyan" />;
      case 'security':
        return <ShieldCheck className="w-4 h-4 text-ubii-purpleLight" />;
      default:
        return <Zap className="w-4 h-4 text-amber-400" />;
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-end bg-black/70 backdrop-blur-sm animate-fade-in">
      <div className="w-full sm:max-w-md h-full bg-ubii-card border-l border-ubii-border p-5 text-white flex flex-col shadow-2xl animate-slide-left">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-ubii-purple/20 border border-ubii-purple/40 flex items-center justify-center relative">
              <Bell className="w-4 h-4 text-ubii-purpleLight" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 bg-ubii-cyan text-black font-extrabold text-[9px] rounded-full flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Centro de Notificaciones</h2>
              <span className="text-[11px] text-slate-400">
                {unreadCount > 0 ? `${unreadCount} no leída(s)` : 'Al día'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={loadNotifications}
              disabled={isLoading}
              className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700 transition"
              title="Refrescar"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-ubii-cyan' : ''}`} />
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filter Pills */}
        <div className="flex gap-1.5 py-3 border-b border-white/5 overflow-x-auto no-scrollbar text-xs font-semibold">
          {[
            { id: 'all', label: 'Todos' },
            { id: 'payments', label: 'Pagos' },
            { id: 'loans', label: 'Préstamos' },
            { id: 'security', label: 'Seguridad' },
          ].map((f) => (
            <button
              key={f.id}
              onClick={() => setActiveFilter(f.id as any)}
              className={`px-3 py-1.5 rounded-xl transition whitespace-nowrap ${
                activeFilter === f.id
                  ? 'bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black font-extrabold'
                  : 'bg-ubii-cardElevated text-slate-400 hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}

          {unreadCount > 0 && (
            <button
              onClick={handleMarkAllRead}
              className="ml-auto px-2.5 py-1 text-[11px] text-ubii-cyan hover:underline flex items-center gap-1 whitespace-nowrap"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Marcar todas</span>
            </button>
          )}
        </div>

        {/* Notifications List */}
        <div className="flex-1 overflow-y-auto py-3 space-y-2.5 no-scrollbar">
          {isLoading ? (
            <div className="p-8 text-center text-xs text-slate-400 space-y-2">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto text-ubii-cyan" />
              <p>Cargando notificaciones...</p>
            </div>
          ) : notifications.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400 space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-slate-800/80 mx-auto flex items-center justify-center">
                <Bell className="w-6 h-6 text-slate-500" />
              </div>
              <p className="font-semibold text-slate-300">Bandeja al día</p>
              <p className="text-[11px] text-slate-500">No tienes notificaciones pendientes en esta categoría.</p>
            </div>
          ) : (
            notifications.map((notif) => (
              <div
                key={notif.id}
                onClick={() => !notif.read && handleMarkAsRead(notif.id)}
                className={`p-3.5 rounded-2xl border transition cursor-pointer ${
                  notif.read
                    ? 'bg-ubii-cardElevated/50 border-white/5 opacity-80'
                    : 'bg-ubii-cardElevated border-ubii-cyan/30 shadow-md'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-xl bg-slate-800 border border-white/5 flex items-center justify-center shrink-0 mt-0.5">
                    {getCategoryIcon(notif.category || notif.type)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <h4 className={`text-xs font-bold truncate ${notif.read ? 'text-slate-200' : 'text-white'}`}>
                        {notif.title}
                      </h4>
                      {!notif.read && (
                        <span className="w-2 h-2 rounded-full bg-ubii-cyan shrink-0" />
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                      {notif.message}
                    </p>
                    <span className="text-[10px] text-slate-500 block mt-1.5 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(notif.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • {new Date(notif.created_at).toLocaleDateString()}
                    </span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
