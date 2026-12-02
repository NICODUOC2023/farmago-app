import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { colors } from '@/constants/colors';
import { formatLastSynced } from '@/constants/stock';
import { SANTIAGO_COMMUNES, type Commune } from '@/data/communes';
import { grantConsent, hasConsent } from '@/services/consents';
import { getCurrentCoordinates, LocationError, type Coordinates } from '@/services/location';
import { findPharmacyCoverage, formatDistance, type PharmacyCoverage } from '@/services/pharmacies';
import { useCoverage } from '@/store/coverage';

const COVERAGE_RADIUS_M = 10_000;
const MAX_PER_MEDICATION = 5;

type Status = 'choose_location' | 'loading' | 'success' | 'error';

type PartialGroup = { medicationId: string; medication: string; pharmacies: PharmacyCoverage[] };

function groupCoverage(rows: PharmacyCoverage[], medications: { id: string; name: string }[]) {
  // La RPC ordena por cantidad de medicamentos cubiertos, frescura y distancia.
  const full = rows.find((r) => r.required_count > 0 && r.matched_count >= r.required_count) ?? null;
  const partial: PartialGroup[] = medications.map((med) => ({
    medicationId: med.id,
    medication: med.name,
    pharmacies: rows
      .filter((r) => r.matched_medications.some((m) => m.medication_id === med.id))
      .sort((a, b) => a.distance_m - b.distance_m)
      .slice(0, MAX_PER_MEDICATION),
  }));
  return { full, partial };
}

export default function CoberturaScreen() {
  const router = useRouter();
  const medications = useCoverage((s) => s.medications);
  const setMapTarget = useCoverage((s) => s.setMapTarget);

  const [status, setStatus] = useState<Status>('loading');
  const [origin, setOrigin] = useState<{ coords: Coordinates; label: string } | null>(null);
  const [rows, setRows] = useState<PharmacyCoverage[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const search = useCallback(
    async (coords: Coordinates, label: string) => {
      setOrigin({ coords, label });
      setStatus('loading');
      setErrorMessage(null);
      try {
        const result = await findPharmacyCoverage({
          medicationIds: medications.map((m) => m.id),
          latitude: coords.latitude,
          longitude: coords.longitude,
          radiusM: COVERAGE_RADIUS_M,
        });
        setRows(result);
        setStatus('success');
      } catch (e) {
        setErrorMessage(e instanceof Error ? e.message : 'No pudimos buscar la cobertura.');
        setStatus('error');
      }
    },
    [medications],
  );

  const locateWithGps = useCallback(async (explicit = false) => {
    setStatus('loading');
    try {
      // Tocar "Usar mi ubicación actual" junto al aviso cuenta como autorización.
      if (explicit) await grantConsent('geolocation_processing');
      const coords = await getCurrentCoordinates({ enableLocationServices: true });
      await search(coords, 'Ubicación actual');
    } catch (e) {
      setErrorMessage(e instanceof LocationError ? e.message : 'No pudimos obtener tu ubicación.');
      setStatus('choose_location');
    }
  }, [search]);

  useEffect(() => {
    let mounted = true;
    // Solo usamos GPS automáticamente si el usuario ya autorizó la ubicación.
    void hasConsent('geolocation_processing').then((granted) => {
      if (!mounted) return;
      if (granted) void locateWithGps();
      else setStatus('choose_location');
    });
    return () => {
      mounted = false;
    };
  }, [locateWithGps]);

  const { full, partial } = useMemo(() => groupCoverage(rows, medications), [rows, medications]);

  const showPharmacyOnMap = (pharmacy: PharmacyCoverage, medicationId?: string) => {
    setMapTarget({
      pharmacy,
      medication:
        pharmacy.matched_medications.find((m) => m.medication_id === medicationId) ??
        pharmacy.matched_medications[0] ??
        null,
    });
    router.replace('/');
  };

  if (medications.length === 0) {
    return (
      <View className="flex-1 bg-background">
        <ScreenHeader title="Cobertura de receta" />
        <View className="flex-1 items-center justify-center px-8">
          <Text className="text-center font-plus-semibold text-text-primary">
            Escanea una receta para buscar farmacias que tengan todos sus medicamentos.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title="Cobertura de receta" />
      <ScrollView contentContainerClassName="gap-4 px-5 pb-10 pt-2">
        <Text className="font-plus-medium text-[12px] text-text-secondary">
          {medications.map((m) => m.name).join(' · ')}
        </Text>

        {status === 'choose_location' ? (
          <View className="rounded-3xl bg-surface px-4 py-4">
            <Text className="font-plus-bold text-[15px] text-text-primary">¿Desde dónde buscamos?</Text>
            {errorMessage ? (
              <Text className="mt-1 font-plus-medium text-[12px]" style={{ color: '#D6455D' }}>{errorMessage}</Text>
            ) : null}
            <Pressable onPress={() => void locateWithGps(true)} accessibilityRole="button" className="mt-3 items-center rounded-full bg-primary py-3">
              <Text className="font-plus-semibold text-[14px] text-white">Usar mi ubicación actual</Text>
            </Pressable>
            <Text className="mt-1.5 text-center font-plus-medium text-[11px] text-text-secondary">
              Tu ubicación se usa solo durante esta búsqueda y no se almacena.
            </Text>
            <Text className="mb-1 mt-3 font-plus-medium text-[12px] text-text-secondary">O elige una comuna</Text>
            {SANTIAGO_COMMUNES.map((commune: Commune) => (
              <Pressable
                key={commune.name}
                onPress={() => void search({ latitude: commune.latitude, longitude: commune.longitude }, commune.name)}
                className="rounded-2xl px-3 py-2.5 active:bg-primarySoft">
                <Text className="font-plus-medium text-[14px] text-text-primary">{commune.name}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {status === 'loading' ? (
          <View className="flex-row items-center rounded-3xl bg-surface px-4 py-4">
            <ActivityIndicator color={colors.primary} />
            <Text className="ml-3 font-plus-medium text-[14px] text-text-primary">Buscando farmacias…</Text>
          </View>
        ) : null}

        {status === 'error' ? (
          <View className="rounded-3xl bg-surface px-4 py-4">
            <Text className="font-plus-bold text-[15px] text-text-primary">No pudimos completar la búsqueda</Text>
            <Text className="mt-1 font-plus-medium text-[12px] text-text-secondary">{errorMessage}</Text>
            <Pressable
              onPress={() => (origin ? void search(origin.coords, origin.label) : setStatus('choose_location'))}
              accessibilityRole="button"
              className="mt-3 items-center rounded-full bg-primary py-3">
              <Text className="font-plus-semibold text-[14px] text-white">Reintentar</Text>
            </Pressable>
          </View>
        ) : null}

        {status === 'success' ? (
          <>
            <Text className="font-plus-medium text-[12px] text-text-secondary">
              Farmacias a menos de {COVERAGE_RADIUS_M / 1000} km de {origin?.label ?? 'tu ubicación'}, con stock actualizado en las últimas 12 horas.
            </Text>

            {full ? (
              <View className="rounded-3xl bg-surface px-4 py-4 shadow-lg shadow-indigo-950/10">
                <Text className="font-plus-bold text-[15px] text-text-primary">
                  Encontramos todos los medicamentos en una farmacia
                </Text>
                <Text className="mt-1 font-plus-semibold text-[14px] text-text-primary">{full.pharmacy_name}</Text>
                <Text className="font-plus-medium text-[12px] text-text-secondary">{full.address ?? 'Dirección no informada'}</Text>
                <Text className="mt-2 font-plus-medium text-[12px] text-text-secondary">
                  Distancia: {formatDistance(full.distance_m)}
                </Text>
                <Text className="font-plus-medium text-[12px] text-text-secondary">
                  Total estimado: {full.total_price != null ? `$${full.total_price.toLocaleString('es-CL')}` : '-'}
                </Text>
                <Text className="font-plus-medium text-[12px] text-text-secondary">
                  Stock actualizado: {formatLastSynced(full.last_synced_at)}
                </Text>
                <View className="mt-3 gap-1.5">
                  {full.matched_medications.map((m) => (
                    <View key={m.medication_id} className="flex-row justify-between">
                      <Text className="flex-1 pr-2 font-plus-medium text-[12px] text-text-primary">{m.name}</Text>
                      <Text className="font-plus-medium text-[12px] text-text-secondary">
                        {m.price != null ? `$${m.price.toLocaleString('es-CL')}` : '-'}
                      </Text>
                    </View>
                  ))}
                </View>
                <Pressable onPress={() => showPharmacyOnMap(full)} accessibilityRole="button" accessibilityLabel="Ver en el mapa" className="mt-4 items-center justify-center rounded-full bg-primary py-3">
                  <Text className="font-plus-semibold text-[14px] text-white">Ver en el mapa</Text>
                </Pressable>
              </View>
            ) : (
              <View className="rounded-3xl bg-surface px-4 py-4">
                <Text className="font-plus-bold text-[15px] text-text-primary">
                  Ninguna farmacia tiene todos los medicamentos
                </Text>
                <Text className="mt-1 font-plus-medium text-[12px] text-text-secondary">
                  Resultados agrupados por medicamento (máximo {MAX_PER_MEDICATION} farmacias por medicamento).
                </Text>
              </View>
            )}

            {!full
              ? partial.map((group) => (
                  <View key={group.medicationId} className="rounded-3xl bg-surface px-4 py-4">
                    <Text className="font-plus-bold text-[14px] text-text-primary">{group.medication}</Text>
                    {group.pharmacies.length === 0 ? (
                      <Text className="mt-1 font-plus-medium text-[12px] text-text-secondary">
                        Sin stock vigente en farmacias cercanas.
                      </Text>
                    ) : (
                      <View className="mt-2 gap-2">
                        {group.pharmacies.map((p) => {
                          const med = p.matched_medications.find((m) => m.medication_id === group.medicationId);
                          return (
                            <View key={p.pharmacy_id} className="rounded-2xl border border-black/5 px-3 py-2">
                              <Text className="font-plus-semibold text-[13px] text-text-primary">{p.pharmacy_name}</Text>
                              <Text className="font-plus-medium text-[11px] text-text-secondary">
                                {formatDistance(p.distance_m)}
                                {med?.price != null ? ` · $${med.price.toLocaleString('es-CL')}` : ''}
                              </Text>
                              <Text className="font-plus-medium text-[11px] text-text-secondary">
                                Stock: {med?.quantity ?? '-'} · Actualización: {formatLastSynced(med?.last_synced_at ?? null)}
                              </Text>
                              <Pressable
                                onPress={() => showPharmacyOnMap(p, group.medicationId)}
                                accessibilityRole="button"
                                accessibilityLabel="Ver en el mapa"
                                className="mt-2 self-start rounded-full bg-primary px-3 py-1.5">
                                <Text className="text-[11px] font-plus-semibold text-white">Ver en el mapa</Text>
                              </Pressable>
                            </View>
                          );
                        })}
                      </View>
                    )}
                  </View>
                ))
              : null}

            <Pressable onPress={() => setStatus('choose_location')} accessibilityRole="button" className="items-center justify-center rounded-full bg-primarySoft py-3">
              <Text className="font-plus-semibold text-[13px] text-primary">Cambiar ubicación</Text>
            </Pressable>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}
