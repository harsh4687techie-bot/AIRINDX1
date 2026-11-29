import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { apiClient } from '../src/services/apiClient.js';
import { appState } from '../src/state/appState.js';
import { renderPollutants } from '../src/pages/pollutants.js';
import { renderHistoricalAnalysis } from '../src/pages/historicalAnalysis.js';
import { renderWeather } from '../src/pages/weather.js';
import { renderAiAssistant } from '../src/pages/aiAssistant.js';
import { renderLiveDashboard } from '../src/pages/liveDashboard.js';

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

function makeHistoricalPayload({ label = 'Slot', value = 100, range = '24h', metric = 'aqi' } = {}) {
  return {
    status: 'ok',
    dataType: 'simulated',
    source: 'Mock Telemetry',
    timestamp: '2026-11-25T01:00:00+05:30',
    averagingPeriod: '24-hour',
    stationId: 'IND-MH-MUM-BKC04',
    stationName: 'BKC-04',
    range,
    metric,
    standard: 'CPCB_NAQI',
    summary: { mean: value, max: value, min: value, peakLabel: label, minLabel: label },
    anomalies: [],
    series: [
      { label: `${label}-1`, dateIso: '2026-11-24', value, unit: 'CPCB NAQI', aqi: value, windSpeedKmh: 10, pollutants: { pm25: { value: 50 }, pm10: { value: 90 } }, category: { hex: '#F2994A' } },
      { label: `${label}-2`, dateIso: '2026-11-25', value: value + 5, unit: 'CPCB NAQI', aqi: value + 5, windSpeedKmh: 12, pollutants: { pm25: { value: 55 }, pm10: { value: 95 } }, category: { hex: '#F2994A' } },
    ],
  };
}

describe('Phase 2 async race conditions and post-unmount guards', () => {
  beforeEach(() => {
    appState.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('prevents older Pollutants card response from overwriting newer selection', async () => {
    const container = document.createElement('div');
    const cleanup = await renderPollutants(container);

    const slowNo2 = createDeferred();
    const fastO3 = createDeferred();
    vi.spyOn(apiClient, 'getPollutants').mockImplementation(async () => ({
      status: 'ok',
      dataType: 'simulated',
      source: 'Mock',
      timestamp: '2026-11-25T01:00:00+05:30',
      standard: 'CPCB_NAQI',
      overallAqi: 168,
      overallCategory: { label: 'Moderately Polluted' },
      dominantPollutant: 'PM25',
      pollutants: [
        { id: 'pm25', symbol: 'PM2.5', name: 'Fine PM', concentration: 78, unit: 'µg/m³', subIndex: 160, subIndexAvailable: true, averagingPeriod: '24-hour', sources: ['Traffic'], healthEffects: 'Risk' },
        { id: 'no2', symbol: 'NO2', name: 'Nitrogen Dioxide', concentration: 45, unit: 'µg/m³', subIndex: 56, subIndexAvailable: true, averagingPeriod: '24-hour', sources: ['Diesel'], healthEffects: 'Airways' },
        { id: 'o3', symbol: 'O3', name: 'Ground Ozone', concentration: 62, unit: 'µg/m³', subIndex: 62, subIndexAvailable: true, averagingPeriod: '8-hour', sources: ['Photochemical'], healthEffects: 'Oxidation' },
      ],
    }));
    vi.spyOn(apiClient, 'getHistoricalAQI').mockImplementation(({ metric }) =>
      metric === 'no2' ? slowNo2.promise : fastO3.promise
    );

    const no2Card = container.querySelector('.pollutant-card[data-pollutant-id="no2"]');
    const o3Card = container.querySelector('.pollutant-card[data-pollutant-id="o3"]');
    no2Card?.click();
    o3Card?.click();

    fastO3.resolve(makeHistoricalPayload({ label: 'OzoneLatest', value: 62, metric: 'o3' }));
    await flushMicrotasks();
    expect(container.textContent).toContain('O3 — Ground Ozone');

    slowNo2.resolve(makeHistoricalPayload({ label: 'StaleNO2', value: 45, metric: 'no2' }));
    await flushMicrotasks();
    expect(container.textContent).toContain('O3 — Ground Ozone');
    expect(container.textContent).not.toContain('NO2 — Nitrogen Dioxide');
    cleanup();
  });

  it('prevents older Historical Analysis timeframe response from overwriting newer selection', async () => {
    const container = document.createElement('div');
    const cleanup = await renderHistoricalAnalysis(container);

    const slow7d = createDeferred();
    const slow7dDiurnal = createDeferred();
    const fast30d = createDeferred();
    const fast30dDiurnal = createDeferred();
    let callIdx = 0;
    vi.spyOn(apiClient, 'getHistoricalAQI').mockImplementation(() => {
      callIdx += 1;
      if (callIdx === 1) return slow7d.promise;
      if (callIdx === 2) return slow7dDiurnal.promise;
      if (callIdx === 3) return fast30d.promise;
      return fast30dDiurnal.promise;
    });

    const btn7d = container.querySelector('.hist-tf-btn[data-tf="7d"]');
    const btn30d = container.querySelector('.hist-tf-btn[data-tf="30d"]');
    btn7d?.click();
    btn30d?.click();

    fast30d.resolve(makeHistoricalPayload({ label: 'Latest30D', value: 140, range: '30d' }));
    fast30dDiurnal.resolve(makeHistoricalPayload({ label: 'Latest30DDiurnal', value: 140 }));
    await flushMicrotasks();
    expect(container.textContent).toContain('30D Trend');

    slow7d.resolve(makeHistoricalPayload({ label: 'Stale7D', value: 333, range: '7d' }));
    slow7dDiurnal.resolve(makeHistoricalPayload({ label: 'Stale7DDiurnal', value: 333 }));
    await flushMicrotasks();
    expect(container.textContent).toContain('30D Trend');
    expect(container.textContent).not.toContain('7D Trend');
    cleanup();
  });

  it('prevents Weather DOM mutation or error render when unmounted mid-fetch', async () => {
    const deferred = createDeferred();
    vi.spyOn(apiClient, 'getWeather').mockReturnValueOnce(deferred.promise);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const pending = renderWeather(container);

    container.remove();
    const snapshot = container.innerHTML;

    deferred.reject(new Error('Late weather error'));
    const cleanup = await pending;
    await flushMicrotasks();

    expect(container.innerHTML).toBe(snapshot);
    expect(container.textContent).not.toContain('Unable to Load Weather Data');
    cleanup();
  });

  it('prevents AI Assistant pending response from mutating appState or DOM after unmount', async () => {
    const deferredAi = createDeferred();
    vi.spyOn(apiClient, 'sendAIMessage').mockReturnValueOnce(deferredAi.promise);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const cleanup = await renderAiAssistant(container);

    const input = container.querySelector('#aiPromptInput');
    const form = container.querySelector('#aiPromptForm');
    input.value = 'Is it safe outside?';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    expect(appState.getState().aiConversation.length).toBe(1);
    cleanup();
    const domSnapshot = container.innerHTML;

    deferredAi.resolve({
      status: 'ok',
      groundedContext: { city: 'Mumbai', aqi: 168, standard: 'CPCB_NAQI' },
      sections: {
        observedConditions: 'Late ghost response',
        interpretation: 'Ghost',
        recommendations: 'Ghost',
        dataLimitations: 'Ghost',
      },
      disclaimer: 'Non-medical',
    });
    await flushMicrotasks();

    expect(appState.getState().aiConversation.length).toBe(1);
    expect(container.innerHTML).toBe(domSnapshot);
    expect(container.textContent).not.toContain('Late ghost response');
  });

  it('prevents concurrent Live Dashboard Copilot responses from overwriting newer briefing or mutating after unmount', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const cleanup = await renderLiveDashboard(container);

    const slowFirst = createDeferred();
    const fastSecond = createDeferred();
    vi.spyOn(apiClient, 'sendAIMessage')
      .mockReturnValueOnce(slowFirst.promise)
      .mockReturnValueOnce(fastSecond.promise);

    const quickBtns = container.querySelectorAll('.dash-quick-q');
    quickBtns[0]?.click();
    quickBtns[1]?.click();

    fastSecond.resolve({
      status: 'ok',
      sections: {
        observedConditions: 'Newest 24h trend briefing.',
        recommendations: 'Check peak evening hours.',
      },
    });
    await flushMicrotasks();

    const box = container.querySelector('#dashBriefingBox');
    expect(box?.textContent).toContain('Newest 24h trend briefing.');

    slowFirst.resolve({
      status: 'ok',
      sections: {
        observedConditions: 'Stale slow exercise briefing.',
        recommendations: 'Stale advice.',
      },
    });
    await flushMicrotasks();

    expect(box?.textContent).toContain('Newest 24h trend briefing.');
    expect(box?.textContent).not.toContain('Stale slow exercise briefing.');

    // Also confirm no mutation after unmount
    const thirdPending = createDeferred();
    vi.spyOn(apiClient, 'sendAIMessage').mockReturnValueOnce(thirdPending.promise);
    quickBtns[0]?.click();
    cleanup();
    const snapshot = box?.innerHTML;

    thirdPending.resolve({
      status: 'ok',
      sections: {
        observedConditions: 'Post-unmount ghost briefing.',
        recommendations: 'None.',
      },
    });
    await flushMicrotasks();
    expect(box?.innerHTML).toBe(snapshot);
  });

  it('ignores initial pending fetches after unmount across Pollutants, Historical Analysis, and AI Assistant, and guards concurrent AI queries', async () => {
    // 1. Unmount during pending initial Pollutants & Historical Analysis fetches
    const pollDef = createDeferred();
    const histDef = createDeferred();
    vi.spyOn(apiClient, 'getPollutants').mockReturnValueOnce(pollDef.promise);
    vi.spyOn(apiClient, 'getHistoricalAQI').mockReturnValue(histDef.promise);

    const pollContainer = document.createElement('div');
    document.body.appendChild(pollContainer);
    const pollPending = renderPollutants(pollContainer);
    pollContainer.remove();
    const pollSnap = pollContainer.innerHTML;
    pollDef.reject(new Error('Late pollutant error'));
    const pollCleanup = await pollPending;
    expect(pollContainer.innerHTML).toBe(pollSnap);
    pollCleanup();

    const histContainer = document.createElement('div');
    document.body.appendChild(histContainer);
    const histPending = renderHistoricalAnalysis(histContainer);
    histContainer.remove();
    const histSnap = histContainer.innerHTML;
    histDef.reject(new Error('Late history error'));
    const histCleanup = await histPending;
    expect(histContainer.innerHTML).toBe(histSnap);
    histCleanup();

    // 2. Concurrent AI Assistant queries keep only latest response in appState & thread
    vi.restoreAllMocks();
    const aiContainer = document.createElement('div');
    document.body.appendChild(aiContainer);
    const aiCleanup = await renderAiAssistant(aiContainer);

    const slowAi = createDeferred();
    const fastAi = createDeferred();
    vi.spyOn(apiClient, 'sendAIMessage')
      .mockReturnValueOnce(slowAi.promise)
      .mockReturnValueOnce(fastAi.promise);

    const input = aiContainer.querySelector('#aiPromptInput');
    const form = aiContainer.querySelector('#aiPromptForm');
    input.value = 'First slow query';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    input.value = 'Second fast query';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    fastAi.resolve({
      status: 'ok',
      groundedContext: { city: 'Mumbai', aqi: 168, standard: 'CPCB_NAQI' },
      sections: {
        observedConditions: 'Latest fast AI reply',
        interpretation: 'Ok',
        recommendations: 'Ok',
        dataLimitations: 'Simulated',
      },
      disclaimer: 'Non-medical',
    });
    await flushMicrotasks();

    slowAi.resolve({
      status: 'ok',
      groundedContext: { city: 'Mumbai', aqi: 168, standard: 'CPCB_NAQI' },
      sections: {
        observedConditions: 'Stale slow AI reply',
        interpretation: 'Old',
        recommendations: 'Old',
        dataLimitations: 'Simulated',
      },
      disclaimer: 'Non-medical',
    });
    await flushMicrotasks();

    expect(aiContainer.textContent).toContain('Latest fast AI reply');
    expect(aiContainer.textContent).not.toContain('Stale slow AI reply');
    expect(appState.getState().aiConversation.filter((m) => m.role === 'assistant').length).toBe(1);
    aiCleanup();
  });
});
