import { clearRecentSearches } from '@/services/recentSearches';
import { cancelAllTreatmentReminders } from '@/services/reminders';
import { useCoverage } from '@/store/coverage';
import { usePaywall } from '@/store/paywall';
import { useSearchQuery } from '@/store/searchQuery';
import { useSelectedMedication } from '@/store/selectedMedication';
import { useTreatments } from '@/store/treatments';

/**
 * Borra todo el estado local ligado a una cuenta (datos de salud, búsquedas,
 * recordatorios). Se llama al cerrar sesión y cuando en el dispositivo entra
 * un usuario distinto al dueño de los datos persistidos.
 */
export async function resetUserScopedState(): Promise<void> {
  useTreatments.getState().reset();
  useSelectedMedication.getState().clear();
  useCoverage.getState().clear();
  useSearchQuery.getState().setPendingQuery(null);
  usePaywall.getState().reset();
  await Promise.allSettled([clearRecentSearches(), cancelAllTreatmentReminders()]);
}
