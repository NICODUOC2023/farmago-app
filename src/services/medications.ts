import { SupabaseNotConfiguredError, getSupabase } from '@/lib/supabase';

/**
 * Busqueda de medicamentos por nombre, codigo de barras o descripcion.
 *
 * Requiere sesion autenticada (RLS aplica sobre medications). No consulta
 * pharmacy_stock, disponibilidad ni precios: solo datos del catalogo.
 */

export type MedicationResult = {
  id: string;
  name: string;
  barcode: string | null;
  description: string | null;
  presentation_unit: string | null;
};

export type MedicationSearchErrorCode =
  | 'not_authenticated'
  | 'not_configured'
  | 'request_failed';

export class MedicationSearchError extends Error {
  readonly code: MedicationSearchErrorCode;

  constructor(code: MedicationSearchErrorCode, message: string) {
    super(message);
    this.name = 'MedicationSearchError';
    this.code = code;
  }
}

const MIN_QUERY_LENGTH = 2;
const RESULT_LIMIT = 20;
const FETCH_LIMIT = 40;

/**
 * Prepara el término del usuario para un filtro `.or()` de PostgREST.
 *
 * PostgREST no reconoce `\` como escape fuera de comillas: una coma o un
 * paréntesis en el término rompía el filtro. Por eso:
 *   1. se quitan los comodines de LIKE/PostgREST (`%`, `_`, `*`) y los
 *      caracteres reservados (`,`, `(`, `)`, `"`, `\`) — no aportan a buscar
 *      un medicamento por nombre;
 *   2. el valor va entre comillas dobles, lo que admite espacios, puntos, etc.
 */
function sanitizeSearchTerm(value: string): string {
  return value.replace(/[%_*,()"\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

function buildSearchFilter(term: string): string {
  const contains = `"*${term}*"`;
  return [
    `name.ilike.${contains}`,
    `barcode.ilike.${contains}`,
    `description.ilike.${contains}`,
  ].join(',');
}

function prioritizeByNameStart(results: MedicationResult[], query: string): MedicationResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return results;

  return [...results].sort((a, b) => {
    const aStarts = a.name.toLowerCase().startsWith(q);
    const bStarts = b.name.toLowerCase().startsWith(q);
    if (aStarts !== bStarts) return aStarts ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export async function searchMedications(query: string): Promise<MedicationResult[]> {
  const trimmed = query.trim();

  if (trimmed.length < MIN_QUERY_LENGTH) {
    return [];
  }

  let supabase;
  try {
    supabase = getSupabase();
  } catch (error) {
    if (error instanceof SupabaseNotConfiguredError) {
      throw new MedicationSearchError('not_configured', error.message);
    }
    throw error;
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) {
    throw new MedicationSearchError(
      'not_authenticated',
      'Iniciá sesión para buscar medicamentos.',
    );
  }

  const term = sanitizeSearchTerm(trimmed);
  if (term.length < MIN_QUERY_LENGTH) {
    return [];
  }
  const filter = buildSearchFilter(term);

  const { data, error } = await supabase
    .from('medications')
    .select('id, name, barcode, description, presentation_unit')
    .or(filter)
    .order('name')
    .limit(FETCH_LIMIT);

  if (error) {
    throw new MedicationSearchError('request_failed', error.message);
  }

  const results: MedicationResult[] = (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    barcode: row.barcode ?? null,
    description: row.description ?? null,
    presentation_unit: row.presentation_unit ?? null,
  }));

  // Elimina duplicados por nombre + presentacion (mismo producto en distintas fuentes).
  const seen = new Set<string>();
  const deduped = results.filter((r) => {
    const key = `${r.name.trim().toLowerCase()}|${(r.presentation_unit ?? '').trim().toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return prioritizeByNameStart(deduped, trimmed).slice(0, RESULT_LIMIT);
}
