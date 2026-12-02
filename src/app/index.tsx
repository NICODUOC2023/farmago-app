import { Redirect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { MapScreen } from '@/components/maps/MapScreen';
import { ConsentGate } from '@/components/privacy/ConsentGate';
import { colors } from '@/constants/colors';
import { useAuth } from '@/providers/AuthProvider';
import { checkConsent } from '@/services/consents';

type ConsentState = 'checking' | 'granted' | 'required' | 'error';

export default function HomeScreen() {
  const { user, isLoading } = useAuth();
  // Se depende del id del usuario (no del objeto session) para no volver a
  // consultar en cada refresh del token.
  const userId = user?.id ?? null;
  const [attempt, setAttempt] = useState(0);
  // El resultado queda asociado al usuario e intento que lo produjo; si cambian,
  // el estado derivado vuelve a 'checking' sin setState dentro del efecto.
  const checkKey = `${userId}:${attempt}`;
  const [result, setResult] = useState<{ key: string; state: ConsentState } | null>(null);
  const consentState: ConsentState = result?.key === checkKey ? result.state : 'checking';
  const setConsentState = useCallback((state: ConsentState) => setResult({ key: checkKey, state }), [checkKey]);

  useEffect(() => {
    if (isLoading || !userId) return;
    let mounted = true;
    (async () => {
      try {
        const [terms, privacy] = await Promise.all([
          checkConsent('terms_of_service'),
          checkConsent('privacy_policy'),
        ]);
        if (mounted) setConsentState(terms && privacy ? 'granted' : 'required');
      } catch {
        if (mounted) setConsentState('error');
      }
    })();
    return () => {
      mounted = false;
    };
  }, [userId, isLoading, setConsentState]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (isLoading) {
    return null;
  }

  if (!userId) {
    return <Redirect href="/login" />;
  }

  if (consentState === 'checking') {
    return null;
  }

  if (consentState === 'error') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.background }}>
        <Text style={{ fontSize: 16, fontWeight: '600', color: colors.textPrimary, textAlign: 'center' }}>
          No pudimos conectarnos
        </Text>
        <Text style={{ marginTop: 6, fontSize: 13, color: colors.textSecondary, textAlign: 'center' }}>
          Revisa tu conexión a internet e intenta de nuevo.
        </Text>
        <Pressable
          onPress={retry}
          accessibilityRole="button"
          style={{ marginTop: 16, paddingHorizontal: 24, paddingVertical: 12, borderRadius: 9999, backgroundColor: colors.primary }}>
          <Text style={{ color: '#FFFFFF', fontWeight: '600' }}>Reintentar</Text>
        </Pressable>
      </View>
    );
  }

  if (consentState === 'required') {
    return <ConsentGate onDone={() => setConsentState('granted')} />;
  }

  return <MapScreen />;
}
