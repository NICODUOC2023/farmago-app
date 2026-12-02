import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { isSupabaseConfigured } from '@/lib/supabase';
import { tratamientos, TratamientoGroup } from '@/data/mock';
import { AnalyzedMedicine } from '@/services/gemini';
import { dosesPerDay, localDateKey } from '@/utils/tratamiento';
import { createTreatment, deleteTreatment, loadTreatments, saveIntake } from '@/services/treatments';
import {
  cancelTreatmentReminders,
  scheduleTreatmentReminders,
  syncTreatmentReminders,
} from '@/services/reminders';

type ScanResult = {
  medicamentos: AnalyzedMedicine[];
  medicationIds?: (string | null)[];
  notas: string;
  medico: string | null;
  institucion: string | null;
};

export type SaveResult = { status: 'synced' } | { status: 'local_only'; error: string };

/** Clave del registro de tomas: un arreglo de slots por item y por día. */
const intakeKey = (itemId: string, dateKey: string) => `${itemId}|${dateKey}`;

type TreatmentState = {
  /** Usuario dueño de los datos persistidos en este dispositivo. */
  ownerId: string | null;
  groups: TratamientoGroup[];
  /** Tomas marcadas: `${itemId}|YYYY-MM-DD` -> slots tomados ese día. */
  intakes: Record<string, boolean[]>;
  addFromScan: (receta: ScanResult) => Promise<SaveResult>;
  toggleTaken: (itemId: string, slot: number) => void;
  removeGroup: (groupId: string) => void;
  loadFromSupabase: () => Promise<void>;
  setOwner: (userId: string | null) => void;
  reset: () => void;
};

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

const initialGroups = () => (isSupabaseConfigured ? [] : tratamientos);

/** Devuelve los grupos con `taken` = tomas del día indicado. */
export function groupsForDay(
  groups: TratamientoGroup[],
  intakes: Record<string, boolean[]>,
  dateKey: string = localDateKey(),
): TratamientoGroup[] {
  return groups.map((group) => ({
    ...group,
    items: group.items.map((item) => {
      const doses = item.taken.length || 1;
      const day = intakes[intakeKey(item.id, dateKey)] ?? [];
      return { ...item, taken: Array.from({ length: doses }, (_, i) => day[i] === true) };
    }),
  }));
}

export const useTreatments = create<TreatmentState>()(
  persist(
    (set, get) => ({
      ownerId: null,
      groups: initialGroups(),
      intakes: {},

      addFromScan: async (receta) => {
        const localId = `scan-${newId()}`;
        const createdAt = new Date().toISOString();
        const buildItems = (ids: string[]) =>
          receta.medicamentos.map((med, i) => ({
            id: ids[i],
            pharmacy: 'Receta escaneada',
            medicine: med.nombre,
            dose: med.dosis,
            frequency: med.frecuencia,
            duration: med.duracion,
            taken: Array.from({ length: dosesPerDay(med.frecuencia) }, () => false),
          }));

        const localGroup: TratamientoGroup = {
          id: localId,
          title: `Receta ${new Date().toLocaleDateString('es-CL')}`,
          source: 'escaneado',
          medico: receta.medico,
          institucion: receta.institucion,
          notas: receta.notas,
          createdAt,
          synced: false,
          items: buildItems(receta.medicamentos.map((_, i) => `${localId}-${i}`)),
        };
        set((state) => ({ groups: [localGroup, ...state.groups] }));

        try {
          const created = await createTreatment({
            medicamentos: receta.medicamentos,
            medicationIds: receta.medicationIds,
            notas: receta.notas,
            medico: receta.medico,
            institucion: receta.institucion,
            fromScan: true,
          });
          if (!created) {
            // Supabase no configurado (modo demo): solo existe localmente.
            await scheduleTreatmentReminders(localId, localGroup.items, { startedAt: createdAt });
            return { status: 'synced' };
          }

          // Reemplazamos el grupo local por el remoto con sus IDs reales, para
          // que borrar, marcar tomas y cancelar recordatorios usen el mismo id.
          const remoteGroup: TratamientoGroup = {
            ...localGroup,
            id: created.treatmentId,
            title: created.title,
            source: created.source,
            createdAt: created.createdAt,
            synced: true,
            items: buildItems(created.itemIds),
          };
          set((state) => ({
            groups: state.groups.map((g) => (g.id === localId ? remoteGroup : g)),
          }));
          try {
            await scheduleTreatmentReminders(remoteGroup.id, remoteGroup.items, { startedAt: remoteGroup.createdAt });
          } catch {
            // Sin recordatorios no se pierde el tratamiento.
          }
          return { status: 'synced' };
        } catch (error) {
          return {
            status: 'local_only',
            error: error instanceof Error ? error.message : 'No se pudo guardar en tu cuenta.',
          };
        }
      },

      loadFromSupabase: async () => {
        try {
          const loaded = await loadTreatments(localDateKey());
          if (!loaded) return;
          set((state) => {
            // Los remotos son la fuente de verdad; se conservan los grupos locales
            // que no alcanzaron a sincronizarse para no perderlos.
            const unsynced = state.groups.filter((g) => g.synced === false);
            const intakes = { ...state.intakes };
            for (const [itemId, slots] of Object.entries(loaded.todayTaken)) {
              intakes[intakeKey(itemId, localDateKey())] = slots;
            }
            return { groups: [...unsynced, ...loaded.groups], intakes };
          });
          void syncTreatmentReminders(loaded.groups).catch(() => {});
        } catch {
          // Sin conexión: se mantienen los datos locales del mismo usuario.
        }
      },

      toggleTaken: (itemId, slot) => {
        const dateKey = localDateKey();
        const key = intakeKey(itemId, dateKey);
        const item = get().groups.flatMap((g) => g.items).find((i) => i.id === itemId);
        const doses = item?.taken.length || 1;
        const current = get().intakes[key] ?? [];
        const next = Array.from({ length: doses }, (_, i) => (i === slot ? !current[i] : current[i] === true));
        set((state) => ({ intakes: { ...state.intakes, [key]: next } }));

        void saveIntake({ itemId, dateKey, slot, doses, taken: next[slot] }).catch(() => {
          // Se conserva el registro local; se reintenta en el próximo toggle.
        });
      },

      removeGroup: (groupId) => {
        const group = get().groups.find((g) => g.id === groupId);
        set((state) => {
          const itemIds = new Set(group?.items.map((i) => i.id) ?? []);
          const intakes = Object.fromEntries(
            Object.entries(state.intakes).filter(([key]) => !itemIds.has(key.split('|')[0])),
          );
          return { groups: state.groups.filter((g) => g.id !== groupId), intakes };
        });
        void (async () => {
          try { await cancelTreatmentReminders(groupId); } catch {}
          try { await deleteTreatment(groupId); } catch {}
        })();
      },

      setOwner: (userId) => set({ ownerId: userId }),

      reset: () => set({ ownerId: null, groups: initialGroups(), intakes: {} }),
    }),
    {
      name: 'farmago-treatments',
      version: 2,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({ ownerId: state.ownerId, groups: state.groups, intakes: state.intakes }),
      // La v1 no registraba el dueño de los datos: no se puede saber a qué
      // cuenta pertenecían, así que se descartan (se recargan desde Supabase).
      migrate: () => ({ ownerId: null, groups: initialGroups(), intakes: {} }),
    },
  ),
);
