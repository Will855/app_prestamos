import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X, Bell, CheckCheck, RefreshCw, Receipt, ShieldCheck, BellRing, ArrowDownLeft, Clock } from 'lucide-react';
import { useDialog } from '../hooks/useDialog';
import { formatDate } from '../utils/format';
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
    // `isOpen` es dependencia: sin el, el efecto solo corre al montar (con el
    // drawer cerrado) y la bandeja se quedaba cargando hasta cambiar de filtro.
  }, [isOpen, loadNotifications]);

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
    const className = 'w-4 h-4';
    switch (category) {
      case 'payments':
        return <Receipt className={`${className} text-ubii-ok`} strokeWidth={1.75} aria-hidden="true" />;
      case 'loans':
        return <ArrowDownLeft className={`${className} text-ubii-accent`} strokeWidth={1.75} aria-hidden="true" />;
      case 'security':
        return <ShieldCheck className={`${className} text-ubii-brass`} strokeWidth={1.75} aria-hidden="true" />;
      default:
        return <BellRing className={`${className} text-ubii-muted`} strokeWidth={1.75} aria-hidden="true" />;
    }
  };

  useDialog(isOpen, onClose);

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-[rgba(18,24,27,0.45)]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="notifications-title"
        className="w-full sm:max-w-md h-full bg-ubii-surface text-ubii-ink border-l border-ubii-border shadow-overlay flex flex-col"
      >
        {/* Cabecera */}
        <div className="px-5 pt-4 pb-3 border-b border-ubii-border flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id="notifications-title" className="text-h2 text-ubii-ink">
              Notificaciones
            </h2>
            <p className="text-meta text-ubii-muted">
              {unreadCount > 0 ? `${unreadCount} sin leer` : 'Al día'}
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={loadNotifications}
              disabled={isLoading}
              className="ubii-icon-btn"
              aria-label="Actualizar notificaciones"
            >
              <RefreshCw className={`w-5 h-5 ${isLoading ? 'animate-spin' : ''}`} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button type="button" onClick={onClose} className="ubii-icon-btn" aria-label="Cerrar notificaciones">
              <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Filtros */}
        <div className="px-5 py-3 border-b border-ubii-border flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: 'Todos' },
            { id: 'payments', label: 'Pagos' },
            { id: 'loans', label: 'Préstamos' },
            { id: 'security', label: 'Seguridad' },
          ].map((f) => {
            const selected = activeFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setActiveFilter(f.id as any)}
                aria-pressed={selected}
                className={`min-h-[36px] px-3 rounded-sm border text-meta font-semibold whitespace-nowrap transition-colors duration-150 ease-ubii ${
                  selected
                    ? 'bg-ubii-inset border-ubii-accent text-ubii-accent'
                    : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
                }`}
              >
                {f.label}
              </button>
            );
          })}

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="ml-auto min-h-[36px] px-2 text-meta font-semibold text-ubii-accent hover:underline inline-flex items-center gap-1 whitespace-nowrap"
            >
              <CheckCheck className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              <span>Marcar todas</span>
            </button>
          )}
        </div>

        {/* Lista */}
        <div className="flex-1 overflow-y-auto overscroll-contain">
          {isLoading ? (
            <div className="p-5 space-y-2" aria-live="polite">
              <span className="sr-only">Cargando notificaciones…</span>
              <div className="ubii-skeleton h-20" />
              <div className="ubii-skeleton h-20" />
              <div className="ubii-skeleton h-20" />
            </div>
          ) : notifications.length === 0 ? (
            <div className="p-8 text-center">
              <span className="w-12 h-12 rounded-sm bg-ubii-inset text-ubii-muted flex items-center justify-center mx-auto">
                <Bell className="w-6 h-6" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <p className="text-body font-semibold text-ubii-ink mt-3">Bandeja al día</p>
              <p className="text-meta text-ubii-muted mt-0.5">No tienes notificaciones pendientes en esta categoría.</p>
            </div>
          ) : (
            <ul className="divide-y divide-ubii-border">
              {notifications.map((notif) => (
                <li key={notif.id}>
                  <button
                    type="button"
                    onClick={() => !notif.read && handleMarkAsRead(notif.id)}
                    className="w-full text-left px-5 py-3.5 flex items-start gap-3 transition-colors duration-150 ease-ubii hover:bg-ubii-inset/60"
                  >
                    <span className="w-8 h-8 rounded-sm bg-ubii-inset flex items-center justify-center shrink-0 mt-0.5">
                      {getCategoryIcon(notif.category || notif.type)}
                    </span>
                    <span className="flex-1 min-w-0 block">
                      <span className="flex items-center justify-between gap-2">
                        <span
                          className={`text-body truncate ${
                            notif.read ? 'font-medium text-ubii-muted' : 'font-semibold text-ubii-ink'
                          }`}
                        >
                          {notif.title}
                        </span>
                        {!notif.read && <span className="w-2 h-2 rounded-full bg-ubii-accent shrink-0" aria-hidden="true" />}
                        <span className="sr-only">
                          {notif.read ? 'Leída.' : 'Sin leer. Actívala para marcarla como leída.'}
                        </span>
                      </span>
                      <span className="block text-meta text-ubii-muted mt-1">{notif.message}</span>
                      <span className="mt-1.5 flex items-center gap-1 text-meta text-ubii-muted">
                        <Clock className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                        {new Date(notif.created_at).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })} ·{' '}
                        {formatDate(notif.created_at)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
