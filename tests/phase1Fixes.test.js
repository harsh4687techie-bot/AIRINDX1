import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AQI_STANDARDS, WHO_2021_GUIDELINES } from '../src/data/aqiStandards.js';
import {
  calculateWhoGuidelineComparison,
  getStandardDisplayLabel,
  toGlobeStationMarkers,
} from '../src/utils/formatters.js';
import { apiClient } from '../src/services/apiClient.js';
import { appState } from '../src/state/appState.js';
import { renderExploreMap } from '../src/pages/exploreMap.js';
import { renderLiveDashboard } from '../src/pages/liveDashboard.js';
import { renderAiAssistant } from '../src/pages/aiAssistant.js';

describe('Phase 1 formatters, async error handling, and timer cleanup', () => {
  beforeEach(() => {
    appState.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('preserves exact standard labels, WHO ratio math, and globe markers', () => {
    expect(getStandardDisplayLabel(AQI_STANDARDS.CPCB_NAQI, 'full')).toBe('India CPCB NAQI');
    expect(getStandardDisplayLabel(AQI_STANDARDS.CPCB_NAQI, 'compact')).toBe('CPCB NAQI');
    expect(getStandardDisplayLabel(AQI_STANDARDS.CPCB_NAQI, 'scale')).toBe('India CPCB NAQI (0–500)');
    expect(getStandardDisplayLabel(AQI_STANDARDS.US_EPA, 'full')).toBe('US EPA AQI (May 2024)');
    expect(getStandardDisplayLabel(AQI_STANDARDS.US_EPA, 'short')).toBe('US EPA AQI');

    const ratio = calculateWhoGuidelineComparison('pm25', 75, 'µg/m³', WHO_2021_GUIDELINES.pm25);
    expect(ratio).toEqual({ refLimit: 15, unit: 'µg/m³', pct: 500, barPct: 100 });
    expect(calculateWhoGuidelineComparison('pm25', null, 'µg/m³', WHO_2021_GUIDELINES.pm25)).toBeNull();

    const markers = toGlobeStationMarkers([{ name: 'A', lat: 19, lon: 72, aqi: 100, category: { hex: '#F2994A' } }]);
    expect(markers[0].color).toBe(0xf2994a);
  });

  it('handles Explore Map secondary station directory failure gracefully', async () => {
    vi.spyOn(apiClient, 'getMonitoringStations')
      .mockResolvedValueOnce({ status: 'ok', stations: [] })
      .mockRejectedValueOnce(new Error('Directory unavailable'));

    const container = document.createElement('div');
    await renderExploreMap(container);
    expect(container.textContent).toContain('Unable to Load Explore Map');
    expect(container.textContent).toContain('Directory unavailable');
  });

  it('handles Live Dashboard historical range error without duplicate h1 and supports retry', async () => {
    const container = document.createElement('div');
    const cleanup = await renderLiveDashboard(container);

    const spy = vi.spyOn(apiClient, 'getHistoricalAQI').mockRejectedValueOnce(new Error('Historical timeout'));
    container.querySelector('.dash-range-btn[data-range="7d"]')?.click();
    await new Promise((r) => setTimeout(r, 20));

    const chartBox = container.querySelector('#dashChartContainer');
    expect(chartBox?.textContent).toContain('Unable to Load Historical Trend');
    expect(chartBox?.textContent).toContain('Historical timeout');
    expect(container.querySelectorAll('h1').length).toBe(1);
    expect(chartBox?.querySelector('#retryActionBtn')).toBeNull();

    const retryBtn = chartBox?.querySelector('#retryDashChartBtn');
    expect(retryBtn).not.toBeNull();
    spy.mockRestore();

    retryBtn?.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(chartBox?.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('#dashChartTitle')?.textContent).toBe('Historical AQI Trend (7D)');
    cleanup();
  });

  it('prevents older Live Dashboard timeframe responses from overwriting newer selections', async () => {
    const container = document.createElement('div');
    const cleanup = await renderLiveDashboard(container);

    let resolveSlow7d;
    let resolveFast30d;
    const slowPromise = new Promise((res) => {
      resolveSlow7d = res;
    });
    const fastPromise = new Promise((res) => {
      resolveFast30d = res;
    });

    vi.spyOn(apiClient, 'getHistoricalAQI').mockImplementation(({ range }) =>
      range === '7d' ? slowPromise : fastPromise
    );

    container.querySelector('.dash-range-btn[data-range="7d"]')?.click();
    container.querySelector('.dash-range-btn[data-range="30d"]')?.click();

    resolveFast30d({
      series: [
        { label: 'D1', value: 110, windSpeedKmh: 10 },
        { label: 'D2', value: 120, windSpeedKmh: 12 },
      ],
    });
    await new Promise((r) => setTimeout(r, 15));
    expect(container.querySelector('#dashChartTitle')?.textContent).toBe('Historical AQI Trend (30D)');

    // Late 7d response must be ignored
    resolveSlow7d({
      series: [
        { label: 'Old1', value: 45, windSpeedKmh: 8 },
        { label: 'Old2', value: 50, windSpeedKmh: 9 },
      ],
    });
    await new Promise((r) => setTimeout(r, 15));
    expect(container.querySelector('#dashChartTitle')?.textContent).toBe('Historical AQI Trend (30D)');
    expect(container.querySelector('#dashChartContainer')?.textContent).not.toContain('Old1');
    cleanup();
  });

  it('shows clipboard failure feedback and ignores post-unmount settlement without new timers', async () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('Clipboard blocked')) },
    });

    const container = document.createElement('div');
    const cleanup = await renderAiAssistant(container);

    const input = container.querySelector('#aiPromptInput');
    const form = container.querySelector('#aiPromptForm');
    input.value = 'What is PM2.5?';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(10);

    const copyBtn = container.querySelector('.ai-copy-btn');
    copyBtn?.click();
    await vi.advanceTimersByTimeAsync(10);

    expect(copyBtn?.querySelector('.ai-copy-label')?.textContent).toBe('Copy failed');
    cleanup();
    expect(clearTimeoutSpy).toHaveBeenCalled();

    // Test clipboard settling after unmount
    let resolveDelayedCopy;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn().mockImplementation(
          () =>
            new Promise((res) => {
              resolveDelayedCopy = res;
            })
        ),
      },
    });

    const container2 = document.createElement('div');
    const cleanup2 = await renderAiAssistant(container2);
    const input2 = container2.querySelector('#aiPromptInput');
    const form2 = container2.querySelector('#aiPromptForm');
    input2.value = 'What is PM2.5?';
    form2.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(10);

    const copyBtn2 = container2.querySelector('.ai-copy-btn');
    const label2 = copyBtn2?.querySelector('.ai-copy-label');
    const timerCallsBefore = setTimeoutSpy.mock.calls.length;
    copyBtn2?.click();
    cleanup2();
    resolveDelayedCopy();
    await vi.advanceTimersByTimeAsync(10);

    expect(setTimeoutSpy.mock.calls.length).toBe(timerCallsBefore);
    expect(label2?.textContent).toBe('Copy');
  });
});
