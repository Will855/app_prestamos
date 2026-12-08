import { useState, useCallback, useEffect, useRef } from 'react';
import { UserCreditProfile, Transaction } from '../types';
import { authService, UserDashboardData } from '../services/authService';
import { supabase, isSupabaseConfigured } from '../services/supabaseClient';
import { clearLocalData } from '../services/localDb';

const INITIAL_USER: UserCreditProfile = {
  name: 'Carlos Mendoza',
  ci: 'V-28.123.456',
  phone: '0412-1234567',
  tier: 'bronce',
  tierName: 'Semilla (Bronce)',
  availableLimit: 50.00,
  walletBalance: 0.00,
  totalLimit: 50.00,
  nextTierLimit: 150.00,
  score: 350,
  streak: 0,
  paymentsToNextTier: 3,
  activeLoanAmount: 0.00,
};

interface UseUbiiAuthProps {
  onUserDataLoaded?: (data: UserDashboardData) => void;
  onDemoLoaded?: (demoTransactions: Transaction[]) => void;
  onLogout?: () => void;
  onToast?: (msg: string) => void;
}

export function useUbiiAuth({
  onUserDataLoaded,
  onDemoLoaded,
  onLogout,
  onToast,
}: UseUbiiAuthProps = {}) {
  const [isInitializing, setIsInitializing] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [user, setUser] = useState<UserCreditProfile>(INITIAL_USER);

  // Stable callback refs to prevent effect re-runs
  const callbacksRef = useRef({ onUserDataLoaded, onDemoLoaded, onLogout, onToast });
  useEffect(() => {
    callbacksRef.current = { onUserDataLoaded, onDemoLoaded, onLogout, onToast };
  });

  // Load real user data from Supabase
  const loadSupabaseUserData = useCallback(async (authUserId: string) => {
    try {
      const data = await authService.getDashboardData(authUserId);
      if (data && data.profile) {
        setUser({
          id: data.profile.id,
          authUserId: data.profile.authUserId || authUserId,
          email: data.profile.email,
          name: data.profile.name,
          ci: data.profile.ci,
          phone: data.profile.phone,
          kycStatus: data.profile.kycStatus || 'pending_review',
          tier: data.profile.tier,
          tierName: data.profile.tierName,
          availableLimit: Number(data.profile.availableLimit),
          walletBalance: Number(data.profile.walletBalance ?? 0),
          totalLimit: Number(data.profile.totalLimit),
          nextTierLimit: Number(data.profile.nextTierLimit),
          score: Number(data.profile.score),
          streak: Number(data.profile.streak),
          paymentsToNextTier: Number(data.profile.paymentsToNextTier),
          activeLoanAmount: Number(data.profile.activeLoanAmount),
        });
        callbacksRef.current.onUserDataLoaded?.(data);
        setIsAuthenticated(true);
        setIsDemoMode(false);
      }
    } catch (e) {
      console.error('Error loading Supabase user data:', e);
    }
  }, []);

  // Check existing session on boot
  useEffect(() => {
    async function initSession() {
      try {
        const sessionUser = await authService.getCurrentSession();
        if (sessionUser) {
          await loadSupabaseUserData(sessionUser.id);
        } else {
          await clearLocalData().catch(() => {});
        }
      } catch (err) {
        console.warn('Initial session check failed:', err);
      } finally {
        setIsInitializing(false);
      }
    }
    initSession();
  }, [loadSupabaseUserData]);

  // Supabase Realtime Listener Setup for live data sync (credit lines & KYC profiles)
  useEffect(() => {
    if (isAuthenticated && user.id && isSupabaseConfigured()) {
      const channel = supabase
        .channel(`ubii_updates_${user.id}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'ubii_credit_lines', filter: `profile_id=eq.${user.id}` },
          () => {
            if (user.authUserId) {
              loadSupabaseUserData(user.authUserId);
              callbacksRef.current.onToast?.('⚡ Sincronización de línea de crédito recibida en tiempo real!');
            }
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'ubii_profiles', filter: `id=eq.${user.id}` },
          () => {
            if (user.authUserId) {
              loadSupabaseUserData(user.authUserId);
              callbacksRef.current.onToast?.('⚡ Estado de identidad KYC actualizado en tiempo real!');
            }
          }
        )
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    }
  }, [isAuthenticated, user.id, user.authUserId, loadSupabaseUserData]);

  // Handler: When user logs in or registers through AuthScreen
  const handleAuthSuccess = useCallback((dashboardData: UserDashboardData) => {
    if (dashboardData && dashboardData.profile) {
      setUser({
        id: dashboardData.profile.id,
        authUserId: dashboardData.profile.authUserId,
        email: dashboardData.profile.email,
        name: dashboardData.profile.name,
        ci: dashboardData.profile.ci,
        phone: dashboardData.profile.phone,
        kycStatus: dashboardData.profile.kycStatus || 'pending_review',
        tier: dashboardData.profile.tier,
        tierName: dashboardData.profile.tierName,
        availableLimit: Number(dashboardData.profile.availableLimit),
        walletBalance: Number(dashboardData.profile.walletBalance ?? 0),
        totalLimit: Number(dashboardData.profile.totalLimit),
        nextTierLimit: Number(dashboardData.profile.nextTierLimit),
        score: Number(dashboardData.profile.score),
        streak: Number(dashboardData.profile.streak),
        paymentsToNextTier: Number(dashboardData.profile.paymentsToNextTier),
        activeLoanAmount: Number(dashboardData.profile.activeLoanAmount),
      });
      callbacksRef.current.onUserDataLoaded?.(dashboardData);
      setIsAuthenticated(true);
      setIsDemoMode(false);
      callbacksRef.current.onToast?.(`🎉 ¡Bienvenido a Ubii, ${dashboardData.profile.name}!`);
    }
  }, []);

  // Handler: Explore in demo mode
  const handleExploreDemo = useCallback(() => {
    setIsDemoMode(true);
    setIsAuthenticated(true);
    setUser({
      id: 'demo-carlos-id',
      name: 'Carlos Mendoza (Demo)',
      ci: 'V-24.819.301',
      phone: '0412-5558899',
      tier: 'plata',
      tierName: 'Nivel 2: Plata',
      availableLimit: 150.00,
      walletBalance: 50.00,
      totalLimit: 150.00,
      nextTierLimit: 400.00,
      score: 745,
      streak: 3,
      paymentsToNextTier: 1,
      activeLoanAmount: 0.00,
    });
    const demoTransactions: Transaction[] = [
      {
        id: 'tx-demo-1',
        type: 'level_up',
        title: '¡Ascenso a Nivel Plata!',
        description: 'Cupo incrementado de $50 a $150',
        date: '01 Nov 2026',
        amount: 150.00,
        positive: true,
      },
      {
        id: 'tx-demo-2',
        type: 'repayment',
        title: 'Pago Cuota #3 Semilla',
        description: 'Pago puntual registrado en Banesco',
        date: '28 Oct 2026',
        amount: 12.50,
        positive: false,
      },
    ];
    callbacksRef.current.onDemoLoaded?.(demoTransactions);
  }, []);

  // Handler: Logout
  //
  // (A4/B5) Se limpia la cache local ANTES de cerrar sesion.
  //
  // Sin esto, la cola offline, la instantanea de cartera y las
  // notificaciones del usuario quedan en el dispositivo: la siguiente
  // persona que abra la app en el mismo telefono las veria.
  const handleLogout = useCallback(async () => {
    try {
      await clearLocalData();
    } catch (e) {
      console.warn('No se pudo limpiar la cache local:', e);
    }

    try {
      await authService.logout();
    } catch (e) {
      console.warn('Logout error:', e);
    }

    setIsAuthenticated(false);
    setIsDemoMode(false);
    callbacksRef.current.onLogout?.();
  }, []);

  return {
    user,
    setUser,
    isAuthenticated,
    setIsAuthenticated,
    isDemoMode,
    setIsDemoMode,
    isInitializing,
    loadSupabaseUserData,
    handleAuthSuccess,
    handleExploreDemo,
    handleLogout,
  };
}
