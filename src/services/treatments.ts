import { getSupabase, isSupabaseConfigured } from '@/lib/supabase';
import { dosesPerDay, durationDays, scheduledAt } from '@/utils/tratamiento';
import type { TratamientoGroup, TratamientoItem } from '@/data/mock';
import type { AnalyzedMedicine } from '@/services/gemini';

export type CreateTreatmentInput = {
  medicamentos: AnalyzedMedicine[];
  /** medication_id del catálogo ya resuelto en la pantalla de escaneo (mismo orden). */
  medicationIds?: (string | null)[];
  notas: string;
  medico: string | null;
  institucion: string | null;
  /** true si viene de una receta escaneada: se crea la fila en `prescriptions`. */
  fromScan?: boolean;
};

export type CreatedTreatment = {
  treatmentId: string;
  title: string;
  source: TratamientoGroup['source'];
  createdAt: string;
  /** IDs reales de treatment_medications, en el mismo orden que `medicamentos`. */
  itemIds: string[];
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRemoteId(id: string): boolean {
  return UUID_RE.test(id);
}

async function hasHealthConsent(): Promise<boolean> {
  if (!isSupabaseConfigured) return true;
  const supabase = getSupabase();
  const { data, error } = await (supabase as any).rpc('has_active_consent', { p_type: 'health_data_processing' });
  if (error) throw new Error(error.message);
  return data === true;
}

// Escapa comodines de LIKE para que el nombre se compare literalmente.
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

async function findMedicationId(name: string): Promise<string | null> {
  if (!isSupabaseConfigured || !name.trim()) return null;
  const supabase = getSupabase();
  const { data } = await supabase
    .from('medications')
    .select('id')
    .ilike('name', escapeLike(name.trim()))
    .limit(1);
  return data && data.length ? (data[0].id as string) : null;
}

export async function createTreatment(input: CreateTreatmentInput): Promise<CreatedTreatment | null> {
  if (!isSupabaseConfigured) return null;

  const supabase = getSupabase();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Inicia sesión para guardar tratamientos.');

  const consent = await hasHealthConsent();
  if (!consent) throw new Error('Se requiere consentimiento para datos de salud.');

  // Una receta escaneada se registra como `prescriptions` (sin imagen ni OCR
  // crudo) para que el tratamiento quede con source = 'prescription'. Si no se
  // puede (p. ej. falta el consentimiento de recetas) se guarda como manual.
  let prescriptionId: string | null = null;
  if (input.fromScan) {
    const now = new Date().toISOString();
    const { data: prescription } = await supabase
      .from('prescriptions')
      .insert({
        user_id: session.user.id,
        status: 'confirmed',
        processed_at: now,
        confirmed_at: now,
        doctor_name: input.medico,
        institution: input.institucion,
      })
      .select('id')
      .single();
    prescriptionId = (prescription?.id as string | undefined) ?? null;
  }

  const title = `${prescriptionId ? 'Receta' : 'Tratamiento'} ${new Date().toLocaleDateString('es-CL')}`;
  const { data: treatment, error: tErr } = await supabase
    .from('treatments')
    .insert({
      user_id: session.user.id,
      prescription_id: prescriptionId,
      source: prescriptionId ? 'prescription' : 'manual',
      title,
      doctor_name: input.medico,
      institution: input.institucion,
      notes: input.notas,
      status: 'active',
      started_on: new Date().toISOString().slice(0, 10),
    })
    .select('id, created_at')
    .single();

  if (tErr || !treatment) {
    if (prescriptionId) await supabase.from('prescriptions').delete().eq('id', prescriptionId);
    throw new Error(tErr?.message || 'No se pudo crear el tratamiento.');
  }

  const treatmentId = treatment.id as string;

  try {
    const rows = await Promise.all(
      input.medicamentos.map(async (med, i) => {
        const medicationId = input.medicationIds?.[i] ?? (await findMedicationId(med.nombre));
        return {
          treatment_id: treatmentId,
          medication_id: medicationId,
          custom_name: medicationId ? null : med.nombre,
          dose: med.dosis || null,
          frequency: med.frecuencia || null,
          doses_per_day: dosesPerDay(med.frecuencia),
          duration_days: durationDays(med.duracion),
          is_active: true,
        };
      }),
    );

    const { data: inserted, error: mErr } = await supabase
      .from('treatment_medications')
      .insert(rows)
      .select('id');
    if (mErr || !inserted || inserted.length !== rows.length) {
      throw new Error(mErr?.message || 'No se pudieron guardar los medicamentos.');
    }

    return {
      treatmentId,
      title,
      source: prescriptionId ? 'escaneado' : 'manual',
      createdAt: (treatment.created_at as string) ?? new Date().toISOString(),
      // PostgREST devuelve las filas insertadas en el mismo orden del arreglo.
      itemIds: inserted.map((row) => row.id as string),
    };
  } catch (error) {
    // Sin transacción en el cliente: deshacemos para no dejar un tratamiento a medias.
    await supabase.from('treatments').delete().eq('id', treatmentId);
    if (prescriptionId) await supabase.from('prescriptions').delete().eq('id', prescriptionId);
    throw error;
  }
}

export type LoadedTreatments = {
  groups: TratamientoGroup[];
  /** Tomas registradas hoy, por id de item: slots marcados como tomados. */
  todayTaken: Record<string, boolean[]>;
};

export async function loadTreatments(todayKey: string): Promise<LoadedTreatments | null> {
  if (!isSupabaseConfigured) return null;
  const supabase = getSupabase();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;

  const { data, error } = await supabase
    .from('treatments')
    .select('*, treatment_medications(*, medications(name))')
    .eq('user_id', session.user.id)
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);

  const groups: TratamientoGroup[] = (data ?? []).map((t: Record<string, unknown>) => {
    const meds = (t.treatment_medications as Record<string, unknown>[] | null) ?? [];
    const items: TratamientoItem[] = meds.map((tm) => {
      const med = (tm.medications as Record<string, unknown> | null) ?? {};
      const medName = (tm.custom_name as string) || (med.name as string) || 'Medicamento';
      const doses = (tm.doses_per_day as number) || 1;
      return {
        id: tm.id as string,
        pharmacy: '',
        medicine: medName,
        dose: (tm.dose as string) ?? '',
        frequency: (tm.frequency as string) ?? '',
        duration: tm.duration_days ? `${tm.duration_days} días` : '',
        taken: Array.from({ length: doses }, () => false),
      };
    });
    return {
      id: t.id as string,
      title: (t.title as string) ?? 'Tratamiento',
      source: t.source === 'prescription' ? 'escaneado' : 'manual',
      medico: (t.doctor_name as string) ?? null,
      institucion: (t.institution as string) ?? null,
      notas: (t.notes as string) ?? '',
      createdAt: (t.created_at as string) ?? undefined,
      synced: true,
      items,
    };
  });

  const todayTaken = await loadIntakesForDay(groups, todayKey);
  return { groups, todayTaken };
}

async function loadIntakesForDay(groups: TratamientoGroup[], dateKey: string): Promise<Record<string, boolean[]>> {
  const items = groups.flatMap((g) => g.items);
  if (items.length === 0) return {};

  const [y, m, d] = dateKey.split('-').map(Number);
  const dayStart = new Date(y, m - 1, d, 0, 0, 0, 0);
  const dayEnd = new Date(y, m - 1, d + 1, 0, 0, 0, 0);

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('treatment_intakes')
    .select('treatment_medication_id, scheduled_at, status')
    .in('treatment_medication_id', items.map((item) => item.id))
    .gte('scheduled_at', dayStart.toISOString())
    .lt('scheduled_at', dayEnd.toISOString());
  if (error || !data) return {};

  const result: Record<string, boolean[]> = {};
  for (const item of items) {
    const doses = item.taken.length || 1;
    const slots = Array.from({ length: doses }, () => false);
    for (const row of data) {
      if (row.treatment_medication_id !== item.id || row.status !== 'taken') continue;
      const ts = Date.parse(row.scheduled_at as string);
      const slot = slots.findIndex((_, i) => scheduledAt(dateKey, i, doses).getTime() === ts);
      if (slot >= 0) slots[slot] = true;
    }
    result[item.id] = slots;
  }
  return result;
}

/** Registra (o desmarca) una toma en `treatment_intakes`. */
export async function saveIntake(params: {
  itemId: string;
  dateKey: string;
  slot: number;
  doses: number;
  taken: boolean;
}): Promise<void> {
  if (!isSupabaseConfigured || !isRemoteId(params.itemId)) return;
  const supabase = getSupabase();
  const when = scheduledAt(params.dateKey, params.slot, params.doses).toISOString();
  const { error } = await supabase.from('treatment_intakes').upsert(
    {
      treatment_medication_id: params.itemId,
      scheduled_at: when,
      status: params.taken ? 'taken' : 'pending',
      taken_at: params.taken ? new Date().toISOString() : null,
    },
    { onConflict: 'treatment_medication_id,scheduled_at' },
  );
  if (error) throw new Error(error.message);
}

export async function deleteTreatment(id: string): Promise<void> {
  if (!isSupabaseConfigured || !isRemoteId(id)) return;
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('treatments')
    .delete()
    .eq('id', id)
    .select('prescription_id');
  if (error) throw new Error(error.message);
  const prescriptionId = data?.[0]?.prescription_id as string | null | undefined;
  if (prescriptionId) {
    await supabase.from('prescriptions').delete().eq('id', prescriptionId);
  }
}
