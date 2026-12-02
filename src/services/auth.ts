import type { Session, User } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';

import { getSupabase } from '@/lib/supabase';

export type AuthResult = {
  user: User | null;
  session: Session | null;
};

type Credentials = {
  email: string;
  password: string;
};

type SignUpParams = Credentials & {
  data?: Record<string, unknown>;
  emailRedirectTo?: string;
};

const AUTH_ERROR_MESSAGES: [RegExp, string][] = [
  [/invalid login credentials/i, 'Correo o contraseña incorrectos.'],
  [/email not confirmed/i, 'Debes confirmar tu correo antes de iniciar sesión. Revisa tu bandeja de entrada.'],
  [/user already registered/i, 'Ya existe una cuenta con este correo.'],
  [/password should be at least/i, 'La contraseña es demasiado corta.'],
  [/unable to validate email|invalid email/i, 'El correo no es válido.'],
  [/rate limit|too many requests|security purposes/i, 'Demasiados intentos. Espera un momento e intenta de nuevo.'],
  [/network|failed to fetch/i, 'No hay conexión. Revisa tu internet e intenta de nuevo.'],
  [/same.*password|different from the old/i, 'La nueva contraseña debe ser distinta a la anterior.'],
];

export function translateAuthError(message: string): string {
  const match = AUTH_ERROR_MESSAGES.find(([pattern]) => pattern.test(message));
  return match ? match[1] : message;
}

function rethrow(error: { message: string } | null): void {
  if (error) {
    throw new Error(translateAuthError(error.message));
  }
}

export async function signUp({ email, password, data, emailRedirectTo }: SignUpParams): Promise<AuthResult> {
  const { data: result, error } = await getSupabase().auth.signUp({
    email,
    password,
    options: {
      data,
      emailRedirectTo,
    },
  });
  rethrow(error);
  // Con confirmación por correo activa, Supabase no devuelve error si el correo
  // ya existe (para no revelar cuentas): entrega un usuario sin identidades.
  if (result.user && Array.isArray(result.user.identities) && result.user.identities.length === 0) {
    throw new Error('Ya existe una cuenta con este correo. Inicia sesión o recupera tu contraseña.');
  }
  return { user: result.user, session: result.session };
}

export async function signIn({ email, password }: Credentials): Promise<AuthResult> {
  const { data, error } = await getSupabase().auth.signInWithPassword({ email, password });
  rethrow(error);
  return { user: data.user, session: data.session };
}

export async function signOut(): Promise<void> {
  const { error } = await getSupabase().auth.signOut();
  rethrow(error);
}

export async function getSession(): Promise<Session | null> {
  const { data, error } = await getSupabase().auth.getSession();
  rethrow(error);
  return data.session;
}

export async function resetPassword(
  email: string,
  redirectTo: string = Linking.createURL('/reset-password'),
): Promise<void> {
  const { error } = await getSupabase().auth.resetPasswordForEmail(email, { redirectTo });
  rethrow(error);
}

/** Canjea el `code` PKCE que llega en el enlace de recuperación por una sesión. */
export async function exchangeRecoveryCode(code: string): Promise<void> {
  const { error } = await getSupabase().auth.exchangeCodeForSession(code);
  rethrow(error);
}

export async function updatePassword(password: string): Promise<void> {
  const { error } = await getSupabase().auth.updateUser({ password });
  rethrow(error);
}
