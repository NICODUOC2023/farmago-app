import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, Share, Text, View } from 'react-native';

import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { useAuth } from '@/providers/AuthProvider';
import { exportMyData, requestAccountDeletion, revokeAllConsents } from '@/services/consents';

// Alert con botones no funciona en react-native-web.
function confirmAction(title: string, message: string, confirmText: string): Promise<boolean> {
  if (Platform.OS === 'web') {
    return Promise.resolve(typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`));
  }
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
      { text: confirmText, style: 'destructive', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

function notify(title: string, message: string) {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.alert(`${title}\n\n${message}`);
    return;
  }
  Alert.alert(title, message);
}

export default function PrivacidadScreen() {
  const router = useRouter();
  const { session, user, signOut } = useAuth();
  const [busy, setBusy] = useState(false);

  const exportData = async () => {
    setBusy(true);
    try {
      const data = await exportMyData();
      if (!data) {
        notify('Exportación', 'No se pudo exportar.');
        return;
      }
      await Share.share({
        title: 'Mis datos en farmaGO',
        message: JSON.stringify(data, null, 2),
      });
    } catch (e) {
      notify('Error', e instanceof Error ? e.message : 'No se pudo exportar.');
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    setBusy(true);
    try {
      await signOut();
    } catch {
      // signOut ya limpia el estado local aunque falle la llamada remota.
    } finally {
      setBusy(false);
      router.replace('/login');
    }
  };

  const revoke = async () => {
    const ok = await confirmAction(
      'Revocar consentimientos',
      'Sin los consentimientos de términos y privacidad no puedes usar farmaGO. Se cerrará tu sesión y deberás aceptarlos de nuevo al volver a entrar.',
      'Revocar',
    );
    if (!ok) return;
    setBusy(true);
    try {
      await revokeAllConsents();
      notify('Listo', 'Se revocaron los consentimientos activos.');
      await logout();
    } catch (e) {
      notify('Error', e instanceof Error ? e.message : 'No se pudo revocar.');
    } finally {
      setBusy(false);
    }
  };

  const deleteAccount = async () => {
    const ok = await confirmAction(
      'Eliminar cuenta',
      '¿Seguro que quieres solicitar la eliminación de tu cuenta? Se cerrará tu sesión en este dispositivo.',
      'Solicitar',
    );
    if (!ok) return;
    setBusy(true);
    try {
      await requestAccountDeletion();
      notify('Solicitud enviada', 'Tu cuenta será eliminada conforme al procedimiento.');
      await logout();
    } catch (e) {
      notify('Error', e instanceof Error ? e.message : 'No se pudo solicitar.');
    } finally {
      setBusy(false);
    }
  };

  if (!session) {
    return (
      <View className="flex-1 items-center justify-center bg-background px-6">
        <Text className="text-center text-[16px] font-plus-semibold text-text-primary">Inicia sesión para gestionar tu privacidad</Text>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title="Cuenta y privacidad" />
      <ScrollView contentContainerClassName="gap-4 px-5 py-6">
        {user?.email ? (
          <View className="rounded-3xl bg-surface px-4 py-4">
            <Text className="text-[12px] font-plus-medium text-text-secondary">Sesión iniciada como</Text>
            <Text className="mt-1 font-plus-semibold text-[14px] text-text-primary">{user.email}</Text>
          </View>
        ) : null}

        <View className="rounded-3xl bg-surface px-4 py-4">
          <Text className="font-plus-semibold text-[14px] text-text-primary">Política de privacidad</Text>
          <Text className="mt-1 text-[12px] font-plus-medium text-text-secondary">
            Documento provisional del MVP. Requiere revisión jurídica antes de producción.
          </Text>
        </View>

        <View className="rounded-3xl bg-surface px-4 py-4">
          <Text className="font-plus-semibold text-[14px] text-text-primary">Términos de servicio</Text>
          <Text className="mt-1 text-[12px] font-plus-medium text-text-secondary">
            Documento provisional del MVP. Requiere revisión jurídica antes de producción.
          </Text>
        </View>

        <Pressable onPress={exportData} disabled={busy} accessibilityRole="button" className="rounded-3xl bg-surface px-4 py-4">
          <Text className="font-plus-semibold text-[14px] text-text-primary">Exportar mis datos</Text>
        </Pressable>

        <Pressable onPress={revoke} disabled={busy} accessibilityRole="button" className="rounded-3xl bg-surface px-4 py-4">
          <Text className="font-plus-semibold text-[14px] text-text-primary">Revocar consentimientos</Text>
        </Pressable>

        <Pressable onPress={deleteAccount} disabled={busy} accessibilityRole="button" className="rounded-3xl bg-surface px-4 py-4">
          <Text className="font-plus-semibold text-[14px]" style={{ color: '#D6455D' }}>Solicitar eliminación de cuenta</Text>
        </Pressable>

        <Pressable onPress={logout} disabled={busy} accessibilityRole="button" className="items-center rounded-3xl bg-primary px-4 py-4">
          <Text className="font-plus-semibold text-[14px] text-white">Cerrar sesión</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}
