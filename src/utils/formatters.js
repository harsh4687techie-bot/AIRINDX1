/**
 * Small Shared UI Formatting & Projection Helpers
 * Strictly preserves exact display strings and calculation behavior across pages.
 */

import { AQI_STANDARDS, convertConcentration } from '../data/aqiStandards.js';

/**
 * Formats the AQI standard label cleanly across views while preserving view-specific phrasing.
 * @param {string} standard
 * @param {'full' | 'short' | 'compact' | 'scale'} [variant]
 * @returns {string}
 */
export function getStandardDisplayLabel(standard, variant = 'full') {
  const isEpa = standard === AQI_STANDARDS.US_EPA;
  if (variant === 'compact') {
    return isEpa ? 'US EPA AQI' : 'CPCB NAQI';
  }
  if (variant === 'short') {
    return isEpa ? 'US EPA AQI' : 'India CPCB NAQI';
  }
  if (variant === 'scale') {
    return isEpa ? 'US EPA AQI (May 2024)' : 'India CPCB NAQI (0–500)';
  }
  return isEpa ? 'US EPA AQI (May 2024)' : 'India CPCB NAQI';
}

/**
 * Computes percentage of the WHO 2021 health-based concentration benchmark.
 * Never converts or substitutes missing/invalid readings.
 * @param {string} pollutantId
 * @param {number | null | undefined} value
 * @param {string | null | undefined} unit
 * @param {object | null | undefined} whoGuideline
 * @returns {{ refLimit: number, unit: string, pct: number, barPct: number } | null}
 */
export function calculateWhoGuidelineComparison(pollutantId, value, unit, whoGuideline) {
  if (!whoGuideline || typeof value !== 'number') return null;
  const refLimit = whoGuideline.guideline24h || whoGuideline.guideline8h;
  if (!refLimit) return null;

  const converted =
    unit === whoGuideline.unit
      ? value
      : convertConcentration(pollutantId, value, unit, whoGuideline.unit);

  if (typeof converted !== 'number') return null;
  const pct = Math.round((converted / refLimit) * 100);
  const barPct = Math.min(100, Math.max(8, Math.round(pct / 2)));
  return {
    refLimit,
    unit: whoGuideline.unit,
    pct,
    barPct,
  };
}

/**
 * Projects station telemetry objects into lightweight Three.js globe marker descriptors.
 * @param {Array<object>} stations
 * @returns {Array<{ name: string, lat: number, lon: number, aqi: number, color: number }>}
 */
export function toGlobeStationMarkers(stations = []) {
  return stations.map((s) => ({
    name: s.name,
    lat: s.lat,
    lon: s.lon,
    aqi: s.aqi || 0,
    color: parseInt((s.category?.hex || '#B9ED73').replace('#', ''), 16),
  }));
}
