/**
 * Shared Telemetry & Station Catalog Adapter
 * Normalizes station and city lists from either the local mock provider
 * or live FastAPI backend endpoints without importing mock fixtures.
 */

import { AQI_STANDARDS, getCategoryByAQI } from '../data/aqiStandards.js';
import { apiClient } from './apiClient.js';

export function normalizeStationRecord(station, fallbackStandard = AQI_STANDARDS.CPCB_NAQI) {
  if (!station || typeof station !== 'object') return null;

  const stationId = station.stationId || station.id || '';
  const city = station.city || 'Unknown';
  const state = station.state || '';
  const country = station.country || '';
  const cityId = station.cityId || city.toLowerCase().replace(/\s+/g, '-');
  const standard = station.methodology || station.standard || fallbackStandard;

  const categoryLabel =
    typeof station.category === 'string'
      ? station.category
      : station.category?.label || 'Unavailable';
  const categoryHex =
    (typeof station.category === 'object' && station.category?.hex) ||
    getCategoryByAQI(station.aqi, standard)?.hex ||
    '#F2994A';

  return {
    ...station,
    stationId,
    id: station.id || stationId,
    cityId,
    city,
    state,
    country,
    methodology: standard,
    category: {
      ...(typeof station.category === 'object' && station.category ? station.category : {}),
      label: categoryLabel,
      hex: categoryHex,
    },
  };
}

export function deriveCitiesFromPayloads({
  currentPayload = null,
  stationsPayload = null,
  fallbackStandard = AQI_STANDARDS.CPCB_NAQI,
} = {}) {
  const explicit = currentPayload?.cities || stationsPayload?.cities;
  if (Array.isArray(explicit) && explicit.length > 0) {
    return explicit.map((c) => ({
      cityId: c.cityId || c.id || String(c.name || '').toLowerCase().replace(/\s+/g, '-'),
      name: c.name || c.city || 'Unknown',
      state: c.state || '',
      country: c.country || '',
      defaultStationId: c.defaultStationId || c.stationId || '',
    }));
  }

  const rawStations = Array.isArray(stationsPayload?.stations) ? stationsPayload.stations : [];
  const seen = new Map();
  for (const raw of rawStations) {
    const st = normalizeStationRecord(raw, fallbackStandard);
    if (!st || !st.stationId) continue;
    if (!seen.has(st.cityId)) {
      seen.set(st.cityId, {
        cityId: st.cityId,
        name: st.city,
        state: st.state,
        country: st.country,
        defaultStationId: st.stationId,
      });
    }
  }
  return Array.from(seen.values());
}

export async function fetchStationCatalog({
  client = apiClient,
  standard = AQI_STANDARDS.CPCB_NAQI,
} = {}) {
  const payload = await client.getMonitoringStations({ standard });
  const rawStations = Array.isArray(payload?.stations) ? payload.stations : [];
  const stations = rawStations
    .map((s) => normalizeStationRecord(s, standard))
    .filter((s) => Boolean(s && s.stationId));

  return {
    payload,
    stations,
    cities: deriveCitiesFromPayloads({ stationsPayload: payload, fallbackStandard: standard }),
  };
}

export async function fetchNavbarTelemetry({
  client = apiClient,
  stationId,
  cityId,
  standard = AQI_STANDARDS.CPCB_NAQI,
} = {}) {
  try {
    const currentPayload = await client.getCurrentAQI({ stationId, cityId, standard });
    let stationsPayload = null;
    if (!Array.isArray(currentPayload?.cities) || currentPayload.cities.length === 0) {
      try {
        stationsPayload = await client.getMonitoringStations({ standard });
      } catch {
        stationsPayload = null;
      }
    }

    const station = normalizeStationRecord(currentPayload?.station, standard);
    const cities = deriveCitiesFromPayloads({
      currentPayload,
      stationsPayload,
      fallbackStandard: standard,
    });

    if (!station && cities.length === 0) {
      return {
        status: 'empty',
        station: null,
        cities: [],
        dataType: currentPayload?.dataType || 'simulated',
      };
    }

    return {
      status: 'ready',
      station,
      cities,
      dataType: currentPayload?.dataType || station?.dataType || 'simulated',
    };
  } catch (err) {
    return {
      status: 'error',
      station: null,
      cities: [],
      dataType: client.useMock ? 'simulated' : 'live',
      error: err?.message || 'Unable to reach telemetry provider',
    };
  }
}
