const MAX_DOSES_PER_DAY = 6;
const FIRST_DOSE_HOUR = 8;

const NUMBER_WORDS: Record<string, number> = {
  un: 1,
  una: 1,
  uno: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
};

function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

function parseCount(token: string): number | null {
  if (/^\d+$/.test(token)) return parseInt(token, 10);
  return NUMBER_WORDS[token] ?? null;
}

function clampDoses(n: number): number {
  return Math.max(1, Math.min(MAX_DOSES_PER_DAY, n));
}

// Cuántas tomas al día implica una frecuencia. Acepta las formas habituales en
// recetas chilenas: "cada 8 horas", "c/8 hrs", "c/8h", "8/8 h", "dos veces al día",
// "3 veces por día", "una vez al día", "cada 12 hrs.".
export function dosesPerDay(frequency: string): number {
  if (!frequency) return 1;
  const text = normalize(frequency);

  const perDay = text.match(/(\d+|un|una|uno|dos|tres|cuatro|cinco|seis)\s*(?:vez|veces)\s*(?:al|por|cada|x)?\s*(?:dia|dias)/);
  if (perDay) {
    const n = parseCount(perDay[1]);
    if (n && n >= 1) return clampDoses(n);
  }

  // "cada 8 horas", "c/8 hrs", "c/ 8h", "8/8 h", "cada 8hrs."
  const every = text.match(/(?:cada|c\/|\d+\s*\/)\s*(\d+)\s*(?:h\b|hr|hrs|hora|horas)/);
  if (every) {
    const hours = parseInt(every[1], 10);
    if (hours > 0) return clampDoses(Math.round(24 / hours));
  }

  if (/\bcada\s+(?:un|1)?\s*dia\b|\bdiari[oa]\b|\bal\s+dia\b/.test(text)) return 1;

  return 1;
}

// Duración en días a partir de un texto como "5 días", "2 semanas", "1 mes".
// Devuelve null si no se puede interpretar (p. ej. "uso crónico").
export function durationDays(duration: string | null | undefined): number | null {
  if (!duration) return null;
  const match = normalize(duration).match(/(\d+)\s*(dia|dias|semana|semanas|mes|meses)/);
  if (!match) return null;
  const n = parseInt(match[1], 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = match[2];
  const unitDays = unit.startsWith('sem') ? 7 : unit.startsWith('mes') ? 30 : 1;
  return n * unitDays;
}

// Hora (0-23) de cada toma del día, espaciadas uniformemente desde las 08:00.
// 1 -> [8], 2 -> [8, 20], 3 -> [8, 16, 0], 4 -> [8, 14, 20, 2].
export function doseHours(doses: number): number[] {
  const count = clampDoses(doses || 1);
  const interval = 24 / count;
  return Array.from({ length: count }, (_, i) => Math.round(FIRST_DOSE_HOUR + i * interval) % 24);
}

// Clave de fecha local YYYY-MM-DD.
export function localDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// Instante programado de la toma `slot` en la fecha local `dateKey`.
export function scheduledAt(dateKey: string, slot: number, doses: number): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  const hour = doseHours(doses)[slot] ?? FIRST_DOSE_HOUR;
  return new Date(y, m - 1, d, hour, 0, 0, 0);
}

// Devuelve la duración más larga entre los medicamentos (texto original)
// para mostrarla como "duración total" del tratamiento, o null si ninguna.
export function maxDurationText(durations: string[]): string | null {
  let bestDays = 0;
  let best: string | null = null;
  for (const duracion of durations) {
    const days = durationDays(duracion);
    if (days && days > bestDays) {
      bestDays = days;
      best = duracion;
    }
  }
  return best;
}
