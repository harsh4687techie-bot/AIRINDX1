import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { apiClient, AirindxApiClient } from '../src/services/apiClient.js';
import { fetchNavbarTelemetry } from '../src/services/telemetryCatalog.js';
import { QUICK_PROMPTS } from '../src/constants/assistantPrompts.js';
import { appState } from '../src/state/appState.js';
import { renderNavbar, bindNavbarEvents } from '../src/components/Navbar.js';
import { renderHistoricalAnalysis } from '../src/pages/historicalAnalysis.js';
import { renderAiAssistant } from '../src/pages/aiAssistant.js';

describe('Phase 4: UI decoupling from mock data with non-mock provider', () => {
  let origUseMock;
  let origFetchImpl;

  beforeEach(() => {
    appState.reset();
    origUseMock = apiClient.useMock;
    origFetchImpl = apiClient.fetchImpl;
  });

  afterEach(() => {
    apiClient.useMock = origUseMock;
    apiClient.fetchImpl = origFetchImpl;
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('renders Navbar loading, empty, error, and live FastAPI station/city states without mock fixtures', async () => {
    const loadingHtml = renderNavbar({ currentPath: '/', status: 'loading' });
    expect(loadingHtml).toContain('Loading telemetry...');
    expect(loadingHtml).toContain('Loading cities...');

    const emptyHtml = renderNavbar({ currentPath: '/', status: 'empty', cities: [] });
    expect(emptyHtml).toContain('No active station');
    expect(emptyHtml).toContain('No cities available');

    const fastFetch = vi.fn(async (url) => {
      if (url.includes('/api/v1/aqi/current')) {
        return {
          ok: true,
          json: async () => ({
            status: 'ok',
            dataType: 'live',
            station: {
              id: 'FAST-HYD-01',
              name: 'Sanathnagar FastAPI',
              city: 'Hyderabad',
              state: 'Telangana',
              country: 'India',
              lat: 17.456,
              lon: 78.442,
              aqi: 128,
              standard: 'CPCB_NAQI',
              category: 'Moderately Polluted',
              source: 'CPCB Live',
              timestamp: '2026-11-29T14:00:00+05:30',
            },
          }),
        };
      }
      if (url.includes('/api/v1/stations')) {
        return {
          ok: true,
          json: async () => ({
            status: 'ok',
            dataType: 'live',
            stations: [
              {
                id: 'FAST-HYD-01',
                name: 'Sanathnagar FastAPI',
                city: 'Hyderabad',
                state: 'Telangana',
                country: 'India',
                aqi: 128,
              },
              {
                id: 'FAST-AHM-02',
                name: 'Maninagar FastAPI',
                city: 'Ahmedabad',
                state: 'Gujarat',
                country: 'India',
                aqi: 145,
              },
            ],
          }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const liveClient = new AirindxApiClient({ useMock: false, fetchImpl: fastFetch });
    const navCtx = await fetchNavbarTelemetry({
      client: liveClient,
      stationId: 'FAST-HYD-01',
      cityId: 'hyderabad',
      standard: 'CPCB_NAQI',
    });

    expect(navCtx.status).toBe('ready');
    expect(navCtx.dataType).toBe('live');
    expect(navCtx.station.city).toBe('Hyderabad');
    expect(navCtx.cities.map((c) => c.name)).toEqual(['Hyderabad', 'Ahmedabad']);

    const wrap = document.createElement('div');
    wrap.innerHTML = renderNavbar({ currentPath: '/', ...navCtx });
    bindNavbarEvents(wrap, { cities: navCtx.cities });

    expect(wrap.textContent).toContain('Hyderabad • 128 CPCB');
    expect(wrap.textContent).toContain('Live Backend Telemetry');

    const citySelect = wrap.querySelector('#globalCitySelect');
    citySelect.value = 'ahmedabad';
    citySelect.dispatchEvent(new Event('change'));
    expect(appState.getState().selectedCityId).toBe('ahmedabad');
    expect(appState.getState().selectedStationId).toBe('FAST-AHM-02');

    // Error state check when FastAPI backend is unreachable
    const failingClient = new AirindxApiClient({
      useMock: false,
      fetchImpl: vi.fn().mockRejectedValue(new Error('Connection refused')),
    });
    const errCtx = await fetchNavbarTelemetry({ client: failingClient });
    expect(errCtx.status).toBe('error');
    const errHtml = renderNavbar({ currentPath: '/', ...errCtx });
    expect(errHtml).toContain('Telemetry unavailable');
    expect(errHtml).toContain('Backend Unavailable');
  });

  it('loads Historical Analysis station dropdown and errors from non-mock provider', async () => {
    apiClient.useMock = false;
    apiClient.fetchImpl = vi.fn(async (url) => {
      if (url.includes('/api/v1/stations')) {
        return {
          ok: true,
          json: async () => ({
            status: 'ok',
            dataType: 'live',
            stations: [
              {
                id: 'FAST-CHN-01',
                name: 'Velachery Live Node',
                city: 'Chennai',
                state: 'Tamil Nadu',
                country: 'India',
              },
            ],
          }),
        };
      }
      if (url.includes('/api/v1/history')) {
        return {
          ok: true,
          json: async () => ({
            status: 'ok',
            dataType: 'live',
            source: 'TNPCB Live',
            timestamp: '2026-11-29T14:00:00+05:30',
            stationId: 'FAST-CHN-01',
            stationName: 'Velachery Live Node',
            range: '24h',
            standard: 'CPCB_NAQI',
            averagingPeriod: '1-hour',
            summary: { mean: 88, max: 96, min: 74, peakLabel: '10:00', minLabel: '04:00' },
            anomalies: [],
            series: [
              { label: '04:00', dateIso: '2026-11-29', value: 74, unit: 'CPCB NAQI', aqi: 74, windSpeedKmh: 12 },
              { label: '10:00', dateIso: '2026-11-29', value: 96, unit: 'CPCB NAQI', aqi: 96, windSpeedKmh: 9 },
            ],
          }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const container = document.createElement('div');
    const cleanup = await renderHistoricalAnalysis(container);

    const select = container.querySelector('#histStationSelect');
    expect(select?.textContent).toContain('Chennai — Velachery Live Node');
    expect(select?.textContent).not.toContain('Mumbai');
    expect(container.textContent).toContain('LIVE TELEMETRY');

    select.value = 'FAST-CHN-01';
    select.dispatchEvent(new Event('change'));
    expect(appState.getState().selectedStationId).toBe('FAST-CHN-01');
    cleanup();

    // Error state check when FastAPI fails
    apiClient.fetchImpl = vi.fn().mockRejectedValue(new Error('History API offline'));
    const cleanupErr = await renderHistoricalAnalysis(container);
    expect(container.textContent).toContain('Unable to Load Historical Analysis');
    cleanupErr();
  });

  it('loads AI Assistant stations, shared QUICK_PROMPTS, and live FastAPI responses without mock data', async () => {
    expect(QUICK_PROMPTS.length).toBe(5);
    apiClient.useMock = false;
    apiClient.fetchImpl = vi.fn(async (url) => {
      if (url.includes('/api/v1/aqi/current')) {
        return {
          ok: true,
          json: async () => ({
            status: 'ok',
            dataType: 'live',
            station: {
              id: 'FAST-HYD-01',
              name: 'Sanathnagar FastAPI',
              city: 'Hyderabad',
              state: 'Telangana',
              country: 'India',
              aqi: 128,
              standard: 'CPCB_NAQI',
              category: 'Moderately Polluted',
              source: 'CPCB Live',
              timestamp: '2026-11-29T14:00:00+05:30',
            },
          }),
        };
      }
      if (url.includes('/api/v1/stations')) {
        return {
          ok: true,
          json: async () => ({
            status: 'ok',
            dataType: 'live',
            stations: [],
          }),
        };
      }
      if (url.includes('/api/v1/assistant/chat')) {
        return {
          ok: true,
          json: async () => ({
            status: 'ok',
            dataType: 'live',
            stationId: 'FAST-HYD-01',
            timestamp: '2026-11-29T14:00:00+05:30',
            groundedContext: {
              city: 'Hyderabad',
              aqi: 128,
              standard: 'CPCB_NAQI',
              dominantPollutant: 'PM2.5',
            },
            sections: {
              observedConditions: 'Hyderabad reports 128 CPCB NAQI.',
              interpretation: 'Moderate dust and traffic contribution.',
              recommendations: 'Limit prolonged outdoor exertion if sensitive.',
              dataLimitations: 'Live FastAPI telemetry feed.',
            },
          }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const container = document.createElement('div');
    const cleanup = await renderAiAssistant(container);

    expect(container.textContent).toContain('LIVE TELEMETRY');
    expect(container.textContent).toContain('Hyderabad');
    expect(container.textContent).toContain('No stations available');
    expect(container.querySelector('#aiStationSelect')?.hasAttribute('disabled')).toBe(true);
    expect(container.querySelectorAll('.ai-quick-prompt').length).toBe(QUICK_PROMPTS.length);

    const input = container.querySelector('#aiPromptInput');
    const form = container.querySelector('#aiPromptForm');
    input.value = 'Summarize current air quality';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 20));

    expect(container.textContent).toContain('Hyderabad reports 128 CPCB NAQI.');
    cleanup();
  });
});
