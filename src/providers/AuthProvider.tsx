import type { Session, User } from '@supabase/supabase-js';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';

import { isSupabaseConfigured } from '@/constants/env';
import { getSupabase } from '@/lib/supabase';
import { resetUserScopedState } from '@/store/resetUserState';
import { useTreatments } from '@/store/treatments';
import {
  resetPassword,
  signIn,
  signOut,
  signUp,
  type AuthResult,
} from '@/services/auth';

type AuthContextValue = {
  session: Session | null;
  user: User | null;
  isLoading: boolean;
  isConfigured: boolean;
  signIn: (credentials: { email: string; password: string }) => Promise<AuthResult>;
  signUp: typeof signUp;
  signOut: () => Promise<void>;
  resetPassword: typeof resetPassword;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  // Si Supabase no está configurado no hay nada que cargar.
  const [isLoading, setIsLoading] = useState(isSupabaseConfigured);

  useEffect(() => {
    // Sin variables de entorno no intentamos crear el cliente para no romper
    // la app. La sesión queda nula y el consumidor decide qué hacer.
    if (!isSupabaseConfigured) {
      return;
    }

    let mounted = true;
    const supabase = getSupabase();

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!mounted) return;
        setSession(data.session);
      })
      .catch(() => {
        if (mounted) setSession(null);
      })
      .finally(() => {
        if (mounted) setIsLoading(false);
      });

    const { data: subscription } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      // Cubre también la expiración/revocación de sesión, no solo el botón.
      if (event === 'SIGNED_OUT') void resetUserScopedState();
    });

    return () => {
      mounted = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  // Si entra un usuario distinto al dueño de los datos guardados en este
  // dispositivo, se descartan antes de mostrar nada (datos de salud).
  const userId = session?.user?.id ?? null;
  useEffect(() => {
    if (!userId) return;
    const claim = () => {
      const { ownerId } = useTreatments.getState();
      if (ownerId !== userId) {
        void resetUserScopedState().then(() => useTreatments.getState().setOwner(userId));
      }
    };
    if (useTreatments.persist.hasHydrated()) {
      claim();
      return;
    }
    return useTreatments.persist.onFinishHydration(claim);
  }, [userId]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      isLoading,
      isConfigured: isSupabaseConfigured,
      signIn,
      signUp,
      signOut: async () => {
        try {
          await signOut();
        } finally {
          // Aunque falle la llamada remota (sin red), no dejamos datos locales.
          await resetUserScopedState();
        }
      },
      resetPassword,
    }),
    [session, isLoading],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error('useAuth debe usarse dentro de <AuthProvider />.');
  }
  return value;
}
