import React from 'react';
import { Home, CreditCard, History, User } from 'lucide-react';

export type NavTab = 'home' | 'loans' | 'history' | 'profile';

interface BottomNavProps {
  currentTab: NavTab;
  onChangeTab: (tab: NavTab) => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({ currentTab, onChangeTab }) => {
  const tabs = [
    { id: 'home' as NavTab, label: 'Inicio', icon: Home },
    { id: 'loans' as NavTab, label: 'Créditos', icon: CreditCard },
    { id: 'history' as NavTab, label: 'Actividad', icon: History },
    { id: 'profile' as NavTab, label: 'Perfil', icon: User },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 max-w-md mx-auto">
      <div className="mx-4 mb-3 rounded-3xl glass-nav p-2 border border-white/10 shadow-2xl flex items-center justify-around">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = currentTab === tab.id;

          return (
            <button
              key={tab.id}
              onClick={() => onChangeTab(tab.id)}
              className={`flex-1 py-1.5 flex flex-col items-center justify-center rounded-2xl transition-all relative ${
                isActive ? 'text-ubii-cyan' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <div className="relative">
                <Icon className={`w-5 h-5 transition-transform ${isActive ? 'scale-110' : ''}`} />
                {isActive && (
                  <span className="w-1.5 h-1.5 bg-ubii-cyan rounded-full absolute -bottom-2 left-1/2 -translate-x-1/2 shadow-ubii-cyan" />
                )}
              </div>
              <span className={`text-[10px] font-semibold mt-2 ${isActive ? 'text-white' : ''}`}>
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
