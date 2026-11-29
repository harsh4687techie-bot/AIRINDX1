import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { apiClient } from '../src/services/apiClient.js';
import { appState } from '../src/state/appState.js';
import { renderExploreMap } from '../src/pages/exploreMap.js';
import { renderAiAssistant } from '../src/pages/aiAssistant.js';

describe('Phase 6: Safe decomposition regressions for Explore Map & AI Assistant', () => {
  beforeEach(() => {
    appState.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('preserves cascading filters, 2D SVG layer toggles, empty reset, and search focus in exploreMap.js', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const cleanup = await renderExploreMap(container);

    // Toggle 3D Globe off to verify extracted 2D map renderer & wind overlay path
    container.querySelector('.map-layer-btn[data-layer="globe3d"]')?.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector('#mapVisualStage svg')).not.toBeNull();
    expect(container.querySelectorAll('.map-pin').length).toBeGreaterThan(5);

    // Cascading Country -> State filter
    const countrySelect = container.querySelector('#mapCountryFilter');
    countrySelect.value = 'India';
    countrySelect.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 20));
    expect(appState.getState().mapFilters.country).toBe('India');
    expect(container.querySelector('#mapStateFilter')?.textContent).toContain('Maharashtra');

    // Empty search -> Reset Filters button restores all stations
    vi.useFakeTimers();
    const searchInput = container.querySelector('#mapSearchInput');
    searchInput.value = 'NONEXISTENT_STATION_XYZ';
    searchInput.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(220);
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 20));

    expect(container.querySelector('#resetMapFiltersBtn')).not.toBeNull();
    expect(document.activeElement?.id).toBe('mapSearchInput');

    container.querySelector('#resetMapFiltersBtn')?.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelectorAll('.inspect-station-btn').length).toBeGreaterThan(5);

    cleanup();
  });

  it('preserves sidebar station selection, quick prompts, clear, error retry, and provider toggle in aiAssistant.js', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const cleanup = await renderAiAssistant(container);

    // Provider toggle label switches cleanly without losing chat state
    const toggleBtn = container.querySelector('#aiBackendToggleBtn');
    expect(container.querySelector('#aiProviderLabel')?.textContent).toBe('Mock Grounded Engine');
    toggleBtn?.click();
    expect(apiClient.useMock).toBe(false);
    expect(container.querySelector('#aiProviderLabel')?.textContent).toContain('FastAPI');
    toggleBtn?.click();
    expect(apiClient.useMock).toBe(true);

    // Quick prompt populates thread
    container.querySelector('.ai-quick-prompt')?.click();
    await new Promise((r) => setTimeout(r, 25));
    expect(container.querySelectorAll('.ai-copy-btn').length).toBe(1);

    // Clear restores empty chat prompt state
    container.querySelector('#aiClearChatBtn')?.click();
    expect(container.querySelector('[data-empty-chat]')).not.toBeNull();

    // Error state exposes retry query button that recovers cleanly
    const sendSpy = vi
      .spyOn(apiClient, 'sendAIMessage')
      .mockRejectedValueOnce(new Error('Temporary offline error'));
    container.querySelector('.ai-quick-prompt')?.click();
    await new Promise((r) => setTimeout(r, 25));
    expect(container.textContent).toContain('Temporary offline error');

    sendSpy.mockRestore();
    container.querySelector('.ai-retry-btn')?.click();
    await new Promise((r) => setTimeout(r, 25));
    expect(container.querySelectorAll('.ai-copy-btn').length).toBe(1);

    // Station selector dispatches appState station selection
    const select = container.querySelector('#aiStationSelect');
    const secondVal = select?.options[1]?.value;
    if (secondVal) {
      select.value = secondVal;
      select.dispatchEvent(new Event('change'));
      expect(appState.getState().selectedStationId).toBe(secondVal);
    }

    cleanup();
  });
});
