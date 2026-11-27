import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { apiClient } from '../src/services/apiClient.js';
import { appState } from '../src/state/appState.js';
import { renderCityComparison } from '../src/pages/cityComparison.js';

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeCityPayload(label, aqi = 80, timeframe = 'live') {
  const cityObj = {
    cityId: label.toLowerCase(),
    city: label,
    state: 'State',
    country: 'India',
    stationId: `ST-${label}`,
    aqi,
    category: { label: 'Satisfactory', hex: '#A3D65F' },
    dominantPollutant: 'PM25',
    methodology: 'CPCB_NAQI',
    source: 'Simulated',
    timestamp: '2026-11-25T01:00:00+05:30',
    dataType: 'simulated',
    pollutants: {
      pm25: { value: 45 },
      pm10: { value: 80 },
      no2: { value: 30 },
      o3: { value: 40 },
    },
    weather: { temperatureC: 28, windSpeedKmh: 12 },
    rankBestToWorst: 1,
  };
  return {
    status: 'ok',
    dataType: 'simulated',
    source: 'Simulated',
    timestamp: '2026-11-25T01:00:00+05:30',
    timeframe,
    standard: 'CPCB_NAQI',
    rankingMethodology: 'Ascending order.',
    bestCity: cityObj,
    worstCity: cityObj,
    cities: [cityObj],
    ranked: [cityObj],
    availableCities: [
      { cityId: 'mumbai-in', name: 'Mumbai', country: 'India' },
      { cityId: 'pune-in', name: 'Pune', country: 'India' },
      { cityId: 'nagpur-in', name: 'Nagpur', country: 'India' },
    ],
  };
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

describe('City Comparison async sequencing & unmount lifecycle hardening', () => {
  beforeEach(() => {
    appState.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('1. prevents a slow first comparison response from overwriting a faster second response', async () => {
    const first = createDeferred();
    const second = createDeferred();
    vi.spyOn(apiClient, 'compareCities')
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const container = document.createElement('div');
    const p1 = renderCityComparison(container);
    const p2 = renderCityComparison(container);

    second.resolve(makeCityPayload('SecondCity', 55));
    const cleanup2 = await p2;
    expect(container.textContent).toContain('SecondCity');

    first.resolve(makeCityPayload('StaleFirstCity', 240));
    await p1;
    expect(container.textContent).toContain('SecondCity');
    expect(container.textContent).not.toContain('StaleFirstCity');
    cleanup2();
  });

  it('2. invalidates an older pending response when timeframe changes', async () => {
    const initial = createDeferred();
    const slow7d = createDeferred();
    const fast30d = createDeferred();
    vi.spyOn(apiClient, 'compareCities')
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(slow7d.promise)
      .mockReturnValueOnce(fast30d.promise);

    const container = document.createElement('div');
    const mountPromise = renderCityComparison(container);
    initial.resolve(makeCityPayload('InitialCity', 90, 'live'));
    const cleanup = await mountPromise;

    const btn7d = container.querySelector('.comp-tf-btn[data-comp-tf="7d"]');
    const btn30d = container.querySelector('.comp-tf-btn[data-comp-tf="30d"]');
    btn7d?.click();
    btn30d?.click();

    fast30d.resolve(makeCityPayload('Fast30dCity', 72, '30d'));
    await flushMicrotasks();
    expect(container.textContent).toContain('Fast30dCity');

    slow7d.resolve(makeCityPayload('Stale7dCity', 210, '7d'));
    await flushMicrotasks();
    expect(container.textContent).toContain('Fast30dCity');
    expect(container.textContent).not.toContain('Stale7dCity');
    cleanup();
  });

  it('3. invalidates an older pending response when adding or removing a city', async () => {
    const initial = createDeferred();
    const slowAdd = createDeferred();
    const fastRemove = createDeferred();
    vi.spyOn(apiClient, 'compareCities')
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(slowAdd.promise)
      .mockReturnValueOnce(fastRemove.promise);

    const container = document.createElement('div');
    const mountPromise = renderCityComparison(container);
    initial.resolve(makeCityPayload('mumbai-in', 168));
    const cleanup = await mountPromise;

    const select = container.querySelector('#compAddCitySelect');
    const addBtn = container.querySelector('#compAddCityBtn');
    const removeBtn = container.querySelector('.comp-remove-btn');
    expect(select?.value).toBe('nagpur-in');

    // Capture add -> immediate remove while add request is still pending
    addBtn?.click();
    removeBtn?.click();

    fastRemove.resolve(makeCityPayload('RemovedLatestCity', 65));
    await flushMicrotasks();
    expect(container.textContent).toContain('RemovedLatestCity');

    slowAdd.resolve(makeCityPayload('StaleAddCity', 199));
    await flushMicrotasks();
    expect(container.textContent).toContain('RemovedLatestCity');
    expect(container.textContent).not.toContain('StaleAddCity');
    cleanup();
  });

  it('4. prevents delayed response from mutating DOM after unmount during internal rerender', async () => {
    const initial = createDeferred();
    const pendingTf = createDeferred();
    vi.spyOn(apiClient, 'compareCities')
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(pendingTf.promise);

    const container = document.createElement('div');
    const mountPromise = renderCityComparison(container);
    initial.resolve(makeCityPayload('MountedCity', 88));
    const cleanup = await mountPromise;

    container.querySelector('.comp-tf-btn[data-comp-tf="24h"]')?.click();
    expect(container.textContent).toContain('Computing multi-city air quality comparison');

    // Unmount using the initial page cleanup before pendingTf resolves
    cleanup();
    const snapshotAfterUnmount = container.innerHTML;

    pendingTf.resolve(makeCityPayload('PostUnmountGhostCity', 310));
    await flushMicrotasks();
    expect(container.innerHTML).toBe(snapshotAfterUnmount);
    expect(container.textContent).not.toContain('PostUnmountGhostCity');
  });

  it('5. prevents a rejected stale request from replacing newer successful content with an error state', async () => {
    const first = createDeferred();
    const second = createDeferred();
    vi.spyOn(apiClient, 'compareCities')
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const container = document.createElement('div');
    const p1 = renderCityComparison(container);
    const p2 = renderCityComparison(container);

    second.resolve(makeCityPayload('HealthyLatestCity', 52));
    const cleanup2 = await p2;
    expect(container.textContent).toContain('HealthyLatestCity');

    first.reject(new Error('Stale network failure'));
    await p1;
    expect(container.textContent).toContain('HealthyLatestCity');
    expect(container.textContent).not.toContain('Unable to Load City Comparison');
    expect(container.textContent).not.toContain('Stale network failure');
    cleanup2();
  });

  it('6. cleanup is idempotent', async () => {
    const container = document.createElement('div');
    const cleanup = await renderCityComparison(container);
    expect(() => {
      cleanup();
      cleanup();
      cleanup();
    }).not.toThrow();
  });

  it('7. fresh mount after cleanup works normally and old cleanup cannot disrupt remount', async () => {
    const container = document.createElement('div');
    const cleanup1 = await renderCityComparison(container);
    cleanup1();

    const pendingRemount = createDeferred();
    vi.spyOn(apiClient, 'compareCities').mockReturnValueOnce(pendingRemount.promise);
    const remountPromise = renderCityComparison(container);

    // Calling old cleanup1 during new mount must NOT cancel the fresh lifecycle
    cleanup1();
    pendingRemount.resolve(makeCityPayload('RemountedCity', 64));
    const cleanup2 = await remountPromise;

    expect(container.textContent).toContain('RemountedCity');
    cleanup2();
  });

  it('8. isolates request sequences across two independent containers', async () => {
    const defA = createDeferred();
    const defB = createDeferred();
    vi.spyOn(apiClient, 'compareCities')
      .mockReturnValueOnce(defA.promise)
      .mockReturnValueOnce(defB.promise);

    const containerA = document.createElement('div');
    const containerB = document.createElement('div');

    const pA = renderCityComparison(containerA);
    const pB = renderCityComparison(containerB);

    defB.resolve(makeCityPayload('ContainerBCity', 70));
    const cleanB = await pB;

    defA.resolve(makeCityPayload('ContainerACity', 120));
    const cleanA = await pA;

    expect(containerA.textContent).toContain('ContainerACity');
    expect(containerA.textContent).not.toContain('ContainerBCity');
    expect(containerB.textContent).toContain('ContainerBCity');
    expect(containerB.textContent).not.toContain('ContainerACity');
    cleanA();
    cleanB();
  });
});
