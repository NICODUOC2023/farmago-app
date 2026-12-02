import { create } from 'zustand';
import type { PharmacyCoverage, PharmacyCoverageMedication } from '@/services/pharmacies';

export type CoverageMapTarget = {
  pharmacy: PharmacyCoverage;
  medication: PharmacyCoverageMedication | null;
};

export type CoverageMedication = { id: string; name: string };

type CoverageState = {
  /** Medicamentos de la receta ya resueltos contra el catálogo. */
  medications: CoverageMedication[];
  mapTarget: CoverageMapTarget | null;
  setCoverageInput: (medications: CoverageMedication[]) => void;
  setMapTarget: (target: CoverageMapTarget) => void;
  clearMapTarget: () => void;
  clear: () => void;
};

export const useCoverage = create<CoverageState>((set) => ({
  medications: [],
  mapTarget: null,
  setCoverageInput: (medications) => set({ medications }),
  setMapTarget: (target) => set({ mapTarget: target }),
  clearMapTarget: () => set({ mapTarget: null }),
  clear: () => set({ medications: [], mapTarget: null }),
}));
