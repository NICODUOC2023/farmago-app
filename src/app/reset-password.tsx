import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { colors } from '@/constants/colors';
import { useAuth } from '@/providers/AuthProvider';
import { exchangeRecoveryCode, updatePassword } from '@/services/auth';

type Phase = 'verifying' | 'ready' | 'invalid' | 'done';

/**
 * Destino del enlace de recuperación (farmago://reset-password?code=...).
 * En native el código PKCE se canjea aquí; en web lo hace supabase-js
 * (detectSessionInUrl) y solo esperamos la sesión.
 *
 * Requiere agregar la URL de esta pantalla en Supabase → Auth → URL
 * Configuration → Redirect URLs (p. ej. farmago://reset-password).
 */
export default function ResetPasswordScreen() {
  const router = useRouter();
  const { session, isLoading } = useAuth();
  const params = useLocalSearchParams<{ code?: string; error_description?: string }>();
  const [phase, setPhase] = useState<Phase>('verifying');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const exchanged = useRef(false);

  useEffect(() => {
    if (exchanged.current || isLoading) return;
    exchanged.current = true;

    const run = async () => {
      if (params.error_description) {
        setError(String(params.error_description));
        setPhase('invalid');
        return;
      }
      try {
        if (params.code && Platform.OS !== 'web') {
          await exchangeRecoveryCode(String(params.code));
          setPhase('ready');
        } else if (session) {
          setPhase('ready');
        } else {
          setPhase('invalid');
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : null);
        setPhase('invalid');
      }
    };
    void run();
  }, [isLoading, params.code, params.error_description, session]);

  const submit = async () => {
    if (busy) return;
    if (password.length < 6) {
      setError('La contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (password !== confirm) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await updatePassword(password);
      setPhase('done');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo actualizar la contraseña.');
    } finally {
      setBusy(false);
    }
  };

  const inputStyle = {
    height: 54,
    borderRadius: 14,
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    fontSize: 14,
    color: colors.textPrimary,
    borderWidth: 1,
    borderColor: '#E7E4F6',
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 32 }}
          keyboardShouldPersistTaps="handled">
          <View style={{ width: '100%', maxWidth: 320, alignSelf: 'center' }}>
            <Text style={{ fontSize: 22, fontWeight: '700', color: colors.textPrimary, textAlign: 'center' }}>
              Restablecer contraseña
            </Text>

            {phase === 'verifying' ? (
              <ActivityIndicator style={{ marginTop: 24 }} color={colors.primary} />
            ) : null}

            {phase === 'invalid' ? (
              <>
                <Text style={{ marginTop: 12, fontSize: 14, color: colors.textSecondary, textAlign: 'center' }}>
                  El enlace no es válido o ya expiró. Solicita uno nuevo desde la pantalla de inicio de sesión.
                </Text>
                {error ? (
                  <Text style={{ marginTop: 8, fontSize: 12, color: '#D6455D', textAlign: 'center' }}>{error}</Text>
                ) : null}
              </>
            ) : null}

            {phase === 'ready' ? (
              <View style={{ marginTop: 20, gap: 12 }}>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Nueva contraseña"
                  placeholderTextColor={colors.textSecondary}
                  secureTextEntry
                  autoCapitalize="none"
                  textContentType="newPassword"
                  accessibilityLabel="Nueva contraseña"
                  style={inputStyle}
                />
                <TextInput
                  value={confirm}
                  onChangeText={setConfirm}
                  placeholder="Repite la contraseña"
                  placeholderTextColor={colors.textSecondary}
                  secureTextEntry
                  autoCapitalize="none"
                  textContentType="newPassword"
                  onSubmitEditing={submit}
                  accessibilityLabel="Repetir contraseña"
                  style={inputStyle}
                />
                {error ? (
                  <Text style={{ fontSize: 13, color: '#D6455D' }} accessibilityRole="alert">{error}</Text>
                ) : null}
                <Pressable
                  onPress={submit}
                  disabled={busy}
                  accessibilityRole="button"
                  style={{ marginTop: 8, height: 54, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }}>
                  {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={{ fontSize: 15, fontWeight: '600', color: '#FFFFFF' }}>Guardar contraseña</Text>}
                </Pressable>
              </View>
            ) : null}

            {phase === 'done' ? (
              <Text style={{ marginTop: 12, fontSize: 14, color: '#2F9E8F', textAlign: 'center' }}>
                Tu contraseña se actualizó correctamente.
              </Text>
            ) : null}

            {phase !== 'verifying' && phase !== 'ready' ? (
              <Pressable
                onPress={() => router.replace(phase === 'done' ? '/' : '/login')}
                accessibilityRole="button"
                style={{ marginTop: 20, height: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft }}>
                <Text style={{ fontSize: 14, fontWeight: '600', color: colors.primary }}>
                  {phase === 'done' ? 'Continuar' : 'Volver al inicio de sesión'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
