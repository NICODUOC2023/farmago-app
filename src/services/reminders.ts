import { Alert } from 'react-native';

import type { TratamientoGroup, TratamientoItem } from '@/data/mock';
import { doseHours, durationDays } from '@/utils/tratamiento';

type NotificationsModule = typeof import('expo-notifications');

const ID_PREFIX = 'treatment-';
const DAY_MS = 24 * 60 * 60 * 1000;

async function getNotifications(): Promise<NotificationsModule | null> {
  try {
    return await import('expo-notifications');
  } catch {
    return null;
  }
}

function configureHandler(Notifications: NotificationsModule) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export async function ensurePermissions({ prompt = true }: { prompt?: boolean } = {}): Promise<boolean> {
  const Notifications = await getNotifications();
  if (!Notifications) return false;
  const { status: existing } = await Notifications.getPermissionsAsync();
  if (existing === 'granted') return true;
  if (!prompt) return false;
  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== 'granted') {
    Alert.alert(
      'Notificaciones desactivadas',
      'Activa las notificaciones en los ajustes del dispositivo para recibir recordatorios de tus medicamentos.',
    );
  }
  return status === 'granted';
}

async function cancelByPrefix(Notifications: NotificationsModule, prefix: string) {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  for (const n of scheduled) {
    if (n.identifier.startsWith(prefix)) {
      await Notifications.cancelScheduledNotificationAsync(n.identifier);
    }
  }
}

/**
 * Programa un recordatorio diario por toma, en los horarios que implica la
 * frecuencia (p. ej. "cada 8 horas" -> 08:00, 16:00, 00:00). Si la duración se
 * puede interpretar, se guarda la fecha de término en `data.endsAt` y
 * `pruneExpiredReminders` los cancela al vencer.
 */
export async function scheduleTreatmentReminders(
  treatmentId: string,
  items: TratamientoItem[],
  { startedAt = new Date().toISOString(), prompt = true }: { startedAt?: string; prompt?: boolean } = {},
): Promise<void> {
  const Notifications = await getNotifications();
  if (!Notifications) return;

  const granted = await ensurePermissions({ prompt });
  if (!granted) return;

  configureHandler(Notifications);
  await cancelByPrefix(Notifications, `${ID_PREFIX}${treatmentId}-`);

  const start = Date.parse(startedAt);
  const startMs = Number.isFinite(start) ? start : Date.now();

  for (const item of items) {
    const days = durationDays(item.duration);
    const endsAt = days ? new Date(startMs + days * DAY_MS).toISOString() : null;
    if (endsAt && Date.parse(endsAt) <= Date.now()) continue;

    const hours = doseHours(item.taken.length || 1);
    for (let i = 0; i < hours.length; i++) {
      await Notifications.scheduleNotificationAsync({
        identifier: `${ID_PREFIX}${treatmentId}-${item.id}-${i}`,
        content: {
          title: 'Recordatorio de medicamento',
          body: item.dose ? `${item.medicine} — ${item.dose}` : item.medicine,
          data: { treatmentId, endsAt },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DAILY,
          hour: hours[i],
          minute: 0,
        },
      });
    }
  }
}

export async function cancelTreatmentReminders(treatmentId: string): Promise<void> {
  const Notifications = await getNotifications();
  if (!Notifications) return;
  await cancelByPrefix(Notifications, `${ID_PREFIX}${treatmentId}-`);
}

/** Cancela todos los recordatorios de tratamientos (p. ej. al cerrar sesión). */
export async function cancelAllTreatmentReminders(): Promise<void> {
  const Notifications = await getNotifications();
  if (!Notifications) return;
  await cancelByPrefix(Notifications, ID_PREFIX);
}

/** Cancela los recordatorios cuyo tratamiento ya terminó. */
export async function pruneExpiredReminders(): Promise<void> {
  const Notifications = await getNotifications();
  if (!Notifications) return;
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const now = Date.now();
  for (const n of scheduled) {
    if (!n.identifier.startsWith(ID_PREFIX)) continue;
    const endsAt = (n.content.data as { endsAt?: string | null } | undefined)?.endsAt;
    if (endsAt && Date.parse(endsAt) <= now) {
      await Notifications.cancelScheduledNotificationAsync(n.identifier);
    }
  }
}

/**
 * Deja los recordatorios alineados con los tratamientos del usuario: cancela
 * los de tratamientos que ya no existen y programa los que faltan (p. ej. tras
 * reinstalar o iniciar sesión en otro equipo). No pide permisos.
 */
export async function syncTreatmentReminders(groups: TratamientoGroup[]): Promise<void> {
  const Notifications = await getNotifications();
  if (!Notifications) return;
  if (!(await ensurePermissions({ prompt: false }))) return;

  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const scheduledIds = scheduled.map((n) => n.identifier).filter((id) => id.startsWith(ID_PREFIX));
  const validIds = new Set(groups.map((g) => g.id));

  for (const id of scheduledIds) {
    const owner = groups.find((g) => id.startsWith(`${ID_PREFIX}${g.id}-`));
    if (!owner || !validIds.has(owner.id)) {
      await Notifications.cancelScheduledNotificationAsync(id);
    }
  }

  for (const group of groups) {
    const hasAny = scheduledIds.some((id) => id.startsWith(`${ID_PREFIX}${group.id}-`));
    if (!hasAny && group.items.length > 0) {
      await scheduleTreatmentReminders(group.id, group.items, {
        startedAt: group.createdAt,
        prompt: false,
      });
    }
  }
  await pruneExpiredReminders();
}
