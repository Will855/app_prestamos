import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { LogOut } from 'lucide-react';
import { UbiiLogo } from '../ui/Logo';
import { formatVES } from '../../utils/format';

export type NavTab = 'home' | 'loans' | 'history' | 'profile';

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  onClick: () => void;
}

const itemClass = (active: boolean) =>
  `flex items-center gap-2.5 w-full min-h-[44px] px-3 rounded-md text-body transition-colors duration-150 ease-ubii ${
    active
      ? 'bg-ubii-inset text-ubii-accent font-semibold'
      : 'text-ubii-ink hover:bg-ubii-inset active:bg-ubii-inset'
  }`;

/**
 * Barra lateral fija del escritorio (>= 768 px): logotipo, pestanas, estado de
 * la tasa BCV y salida. En movil no se renderiza.
 */
export const AppSidebar: React.FC<{
  items: NavItem[];
  bcvRate: number;
  onLogout: () => void;
}> = ({ items, bcvRate, onLogout }) => (
  <aside className="hidden md:flex md:flex-col md:fixed md:inset-y-0 md:left-0 md:w-[232px] z-30 bg-ubii-surface border-r border-ubii-border">
    <div className="h-16 px-5 flex items-center border-b border-ubii-border">
      <UbiiLogo />
    </div>

    <nav aria-label="Principal" className="flex-1 px-3 py-4 space-y-1">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            onClick={item.onClick}
            aria-current={item.active ? 'page' : undefined}
            className={itemClass(item.active)}
          >
            <Icon className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate">{item.label}</span>
          </button>
        );
      })}
    </nav>

    <div className="p-4 border-t border-ubii-border space-y-3">
      <div className="text-meta">
        <span className="block text-ubii-muted">Tasa oficial BCV</span>
        <span className="ubii-num font-semibold text-ubii-ink">{formatVES(bcvRate)}</span>
        <span className="text-ubii-muted"> por USD</span>
      </div>
      <button type="button" onClick={onLogout} className="ubii-btn-secondary w-full justify-start">
        <LogOut className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
        <span>Cerrar sesión</span>
      </button>
    </div>
  </aside>
);

/**
 * Barra inferior movil: de borde a borde, opaca, con borde superior y 60 px
 * de alto mas el area segura. Sin barra flotante tipo pastilla.
 */
export const AppTabBar: React.FC<{ items: NavItem[]; onLogout?: () => void }> = ({ items, onLogout }) => {
  const allItems: NavItem[] = onLogout
    ? [...items, { id: 'logout', label: 'Salir', icon: LogOut, active: false, onClick: onLogout }]
    : items;

  return (
    <nav
      aria-label="Principal"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-ubii-surface border-t border-ubii-border"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div
        className="mx-auto max-w-[480px] grid"
        style={{ gridTemplateColumns: `repeat(${allItems.length}, minmax(0, 1fr))` }}
      >
        {allItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              aria-current={item.active ? 'page' : undefined}
              className={`h-[60px] flex flex-col items-center justify-center gap-1 border-t-2 text-meta transition-colors duration-150 ease-ubii ${
                item.active
                  ? 'border-ubii-accent text-ubii-accent font-semibold'
                  : 'border-transparent text-ubii-muted hover:text-ubii-ink'
              }`}
            >
              <Icon className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              <span className="truncate max-w-full px-1">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
