import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { registerContainerCleanup, runContainerCleanup } from '../src/utils/lifecycle.js';
import { appState } from '../src/state/appState.js';
import * as GlobeModule from '../src/components/GlobeScene.js';
import * as SatelliteModule from '../src/services/satelliteLayer.js';
import { apiClient } from '../src/services/apiClient.js';
import { renderExploreMap } from '../src/pages/exploreMap.js';
import { renderLiveDashboard } from '../src/pages/liveDashboard.js';

describe('container lifecycle cleanup registry', () => {
  beforeEach(() => {
    appState.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('runs previous cleanup before registering a new cleanup or unmounting', () => {
    const el = document.createElement('div');
    const first = vi.fn();
    const second = vi.fn();

    registerContainerCleanup(el, first);
    expect(first).not.toHaveBeenCalled();

    registerContainerCleanup(el, second);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();

    runContainerCleanup(el);
    expect(second).toHaveBeenCalledTimes(1);

    // Subsequent cleanup is a no-op
    runContainerCleanup(el);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('keeps Explore Map globe alive on main.js mount and disposes exactly once on unmount', async () => {
    const globeCleanupSpy = vi.fn();
    vi.spyOn(GlobeModule, 'mountGlobeScene').mockReturnValue(globeCleanupSpy);

    const container = document.createElement('main');
    document.body.appendChild(container);

    const cleanup = await renderExploreMap(container);
    // Simulate main.js registering the returned cleanup onto the page container
    registerContainerCleanup(container, cleanup);

    expect(GlobeModule.mountGlobeScene).toHaveBeenCalledTimes(1);
    expect(globeCleanupSpy).not.toHaveBeenCalled();

    // Unmount route
    runContainerCleanup(container);
    expect(globeCleanupSpy).toHaveBeenCalledTimes(1);

    // Calling cleanup again stays idempotent
    cleanup();
    expect(globeCleanupSpy).toHaveBeenCalledTimes(1);
  });

  it('does not mount a globe scene if unmounted while station fetch is pending', async () => {
    const mountSpy = vi.spyOn(GlobeModule, 'mountGlobeScene');
    const resolvers = [];
    vi.spyOn(apiClient, 'getMonitoringStations').mockImplementation(
      () =>
        new Promise((res) => {
          resolvers.push(res);
        })
    );

    const container = document.createElement('main');
    document.body.appendChild(container);

    const pendingRender = renderExploreMap(container);
    // Detach container while initial async fetch is still pending
    container.remove();

    const payload = {
      status: 'ok',
      source: 'Mock',
      timestamp: '2026-11-25T01:00:00+05:30',
      stations: [
        {
          stationId: 'IND-MH-MUM-BKC04',
          cityId: 'mumbai-in',
          name: 'BKC-04',
          city: 'Mumbai',
          state: 'Maharashtra',
          country: 'India',
          lat: 19.0657,
          lon: 72.8687,
          aqi: 168,
          category: { hex: '#F2994A', label: 'Moderately Polluted' },
          pollutants: { pm25: { value: 78.4 }, pm10: { value: 142 } },
          weather: { temperatureC: 31, windSpeedKmh: 14 },
          sensorType: 'Simulated',
          elevationM: 14,
          dataType: 'simulated',
        },
      ],
    };
    resolvers.forEach((res) => res(payload));

    const cleanup = await pendingRender;
    expect(mountSpy).not.toHaveBeenCalled();
    cleanup();
  });

  it('prevents an overtaken async Explore Map render from mounting a duplicate globe scene', async () => {
    const activeGlobeCleanup = vi.fn();
    const mountSpy = vi.spyOn(GlobeModule, 'mountGlobeScene').mockReturnValue(activeGlobeCleanup);

    const firstResolvers = [];
    let callCount = 0;
    const origGetStations = apiClient.getMonitoringStations.bind(apiClient);
    vi.spyOn(apiClient, 'getMonitoringStations').mockImplementation((params) => {
      callCount += 1;
      if (callCount <= 2) {
        return new Promise((res) => {
          firstResolvers.push(res);
        });
      }
      return origGetStations(params);
    });

    const container = document.createElement('main');
    document.body.appendChild(container);

    const firstRender = renderExploreMap(container);
    const secondRender = renderExploreMap(container);
    const cleanupSecond = await secondRender;

    // Resolve the overtaken first render after secondRender already mounted
    firstResolvers.forEach((res) => res({ status: 'ok', stations: [] }));
    await firstRender;

    // Only the latest render mounted a globe scene and left it active
    expect(mountSpy).toHaveBeenCalledTimes(1);
    expect(activeGlobeCleanup).not.toHaveBeenCalled();

    cleanupSecond();
    expect(activeGlobeCleanup).toHaveBeenCalledTimes(1);
  });

  it('ignores CAMS AOD results that resolve after Explore Map unmounts', async () => {
    let resolveCams;
    vi.spyOn(SatelliteModule, 'fetchCopernicusCamsColumn').mockImplementation(
      () =>
        new Promise((res) => {
          resolveCams = res;
        })
    );

    const container = document.createElement('main');
    document.body.appendChild(container);

    const cleanup = await renderExploreMap(container);
    registerContainerCleanup(container, cleanup);

    const btn = container.querySelector('#fetchCamsAodBtn');
    const resultEl = container.querySelector('#camsAodResult');
    btn?.click();
    expect(resultEl?.textContent).toContain('Querying Copernicus CAMS');

    runContainerCleanup(container);
    container.remove();

    resolveCams({
      available: true,
      aod550nm: 0.41,
      aodClassification: { label: 'Elevated Plume (0.35–0.64)' },
      source: 'Copernicus CAMS',
      spatialResolution: '~40 km',
      timestamp: '2026-11-25T02:30 GMT+5:30',
      scientificBoundary: 'Separate from ground AQI.',
    });
    await new Promise((r) => setTimeout(r, 15));

    expect(resultEl?.textContent).toBe('Querying Copernicus CAMS atmospheric column via Open-Meteo...');
  });

  it('disposes latest Explore Map globe cleanup exactly once on route unmount after filter rerenders', async () => {
    const firstGlobeCleanup = vi.fn();
    const filteredGlobeCleanup = vi.fn();
    vi.spyOn(GlobeModule, 'mountGlobeScene')
      .mockReturnValueOnce(firstGlobeCleanup)
      .mockReturnValueOnce(filteredGlobeCleanup);

    const container = document.createElement('main');
    document.body.appendChild(container);

    const outerCleanup = await renderExploreMap(container);
    registerContainerCleanup(container, outerCleanup);

    expect(GlobeModule.mountGlobeScene).toHaveBeenCalledTimes(1);
    expect(firstGlobeCleanup).not.toHaveBeenCalled();

    const countrySelect = container.querySelector('#mapCountryFilter');
    countrySelect.value = 'India';
    countrySelect.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 25));

    expect(GlobeModule.mountGlobeScene).toHaveBeenCalledTimes(2);
    expect(firstGlobeCleanup).toHaveBeenCalledTimes(1);
    expect(filteredGlobeCleanup).not.toHaveBeenCalled();

    // Simulate navigating away via main.js router unmount
    runContainerCleanup(container);
    expect(filteredGlobeCleanup).toHaveBeenCalledTimes(1);

    // Calling unmount / outer cleanup again stays strictly idempotent
    runContainerCleanup(container);
    outerCleanup();
    expect(filteredGlobeCleanup).toHaveBeenCalledTimes(1);
  });

  it('disposes latest Live Dashboard globe cleanup exactly once on route unmount after retry recovery', async () => {
    const retryGlobeCleanup = vi.fn();
    const mountSpy = vi.spyOn(GlobeModule, 'mountGlobeScene').mockReturnValue(retryGlobeCleanup);
    const currentSpy = vi
      .spyOn(apiClient, 'getCurrentAQI')
      .mockRejectedValueOnce(new Error('Initial telemetry failure'));

    const container = document.createElement('main');
    document.body.appendChild(container);

    const outerCleanup = await renderLiveDashboard(container);
    registerContainerCleanup(container, outerCleanup);

    expect(mountSpy).not.toHaveBeenCalled();
    currentSpy.mockRestore();

    container.querySelector('#retryDashboardBtn')?.click();
    await new Promise((r) => setTimeout(r, 25));

    expect(mountSpy).toHaveBeenCalledTimes(1);
    expect(retryGlobeCleanup).not.toHaveBeenCalled();

    // Unmount route after retry succeeded
    runContainerCleanup(container);
    expect(retryGlobeCleanup).toHaveBeenCalledTimes(1);

    outerCleanup();
    expect(retryGlobeCleanup).toHaveBeenCalledTimes(1);
  });

  it('does not mount a Live Dashboard globe scene if unmounted while telemetry fetch is pending', async () => {
    const mountSpy = vi.spyOn(GlobeModule, 'mountGlobeScene');
    let resolveCurrent;
    vi.spyOn(apiClient, 'getCurrentAQI').mockImplementation(
      () =>
        new Promise((res) => {
          resolveCurrent = res;
        })
    );

    const container = document.createElement('main');
    document.body.appendChild(container);

    const pendingRender = renderLiveDashboard(container);
    container.remove();

    resolveCurrent({
      status: 'ok',
      station: {
        stationId: 'IND-MH-MUM-BKC04',
        cityId: 'mumbai-in',
        name: 'BKC-04',
        city: 'Mumbai',
        state: 'Maharashtra',
        country: 'India',
        lat: 19.0657,
        lon: 72.8687,
        aqi: 168,
        dominantPollutant: 'PM25',
        methodology: 'CPCB_NAQI',
        category: { hex: '#F2994A', label: 'Moderately Polluted' },
        pollutants: { pm25: { value: 78.4, unit: 'µg/m³' }, pm10: { value: 142, unit: 'µg/m³' } },
        weather: {
          temperatureC: 31,
          feelsLikeC: 34,
          dewPointC: 22,
          humidityPct: 68,
          windSpeedKmh: 14,
          windCardinal: 'NW',
          windDirectionDeg: 310,
          uvIndex: 6,
          pressureHpa: 1011,
          visibilityKm: 6,
          pblHeightM: 920,
          condition: 'Haze',
        },
        dataType: 'simulated',
        source: 'Mock',
        timestamp: '2026-11-25T01:00:00+05:30',
      },
      cityStations: [],
    });

    const cleanup = await pendingRender;
    expect(mountSpy).not.toHaveBeenCalled();
    cleanup();
  });
});
