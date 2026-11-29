import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as NavbarModule from '../src/components/Navbar.js';
import { appState } from '../src/state/appState.js';
import { AQI_STANDARDS } from '../src/data/aqiStandards.js';
import { mountApp } from '../src/main.js';

async function flushAsync() {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe('Phase 5: Header re-render gating and mountApp subscription cleanup', () => {
  let root;
  let unmount;

  beforeEach(() => {
    appState.reset();
    window.location.hash = '#/';
    root = document.createElement('div');
    root.id = 'app';
    document.body.appendChild(root);
    unmount = null;
  });

  afterEach(() => {
    if (typeof unmount === 'function') unmount();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    window.location.hash = '#/';
  });

  it('does not re-render or replace header on unrelated appState updates, while preserving drawer state', async () => {
    const renderSpy = vi.spyOn(NavbarModule, 'renderNavbar');
    const bindSpy = vi.spyOn(NavbarModule, 'bindNavbarEvents');
    const stubRoutes = {
      '/': async (c) => {
        c.textContent = 'Home';
        return () => {};
      },
      '/pollutants': async (c) => {
        c.textContent = 'Pollutants';
        return () => {};
      },
    };

    unmount = mountApp(root, { routes: stubRoutes });
    await flushAsync();

    // Initial loading shell + initial telemetry ready sync = 2 renders
    expect(renderSpy).toHaveBeenCalledTimes(2);
    expect(bindSpy).toHaveBeenCalledTimes(2);

    const stableHeader = root.querySelector('header');
    expect(stableHeader?.textContent).toContain('Mumbai •');

    // Open mobile drawer to ensure unrelated updates do not reset it
    root.querySelector('#mobileNavToggleBtn')?.click();
    expect(root.querySelector('#mobileNavDrawer')?.classList.contains('hidden')).toBe(false);

    // Trigger multiple unrelated state updates
    appState.updateMapFilters({ severity: 'POOR', searchQuery: 'Chembur' });
    appState.setState({ selectedPollutant: 'no2', historicalRange: '7d', comparisonTimeframe: '30d' });
    appState.addComparisonCity('nagpur-in');
    appState.appendAIMessage({ role: 'user', text: 'Check PM2.5', timeLabel: '14:00' });
    appState.clearAIConversation();
    await flushAsync();

    expect(renderSpy).toHaveBeenCalledTimes(2);
    expect(bindSpy).toHaveBeenCalledTimes(2);
    expect(root.querySelector('header')).toBe(stableHeader);
    expect(root.querySelector('#mobileNavDrawer')?.classList.contains('hidden')).toBe(false);
  });

  it('updates header on relevant state changes and route changes, and stops reacting after unmount', async () => {
    const pageCleanupSpy = vi.fn();
    const renderSpy = vi.spyOn(NavbarModule, 'renderNavbar');
    const stubRoutes = {
      '/': async (c) => {
        c.textContent = 'Home';
        return pageCleanupSpy;
      },
      '/pollutants': async (c) => {
        c.textContent = 'Pollutants';
        return pageCleanupSpy;
      },
    };

    unmount = mountApp(root, { routes: stubRoutes });
    await flushAsync();
    const callsAfterMount = renderSpy.mock.calls.length;

    // Relevant change: selectCity updates pill & city select
    appState.selectCity('pune-in', 'IND-MH-PUN-SHV01');
    await flushAsync();
    expect(root.querySelector('header')?.textContent).toContain('Pune •');
    expect(renderSpy.mock.calls.length).toBeGreaterThan(callsAfterMount);

    // Relevant change: setStandard updates badge to EPA
    appState.setStandard(AQI_STANDARDS.US_EPA);
    await flushAsync();
    expect(root.querySelector('header')?.textContent).toContain('EPA');

    // Route change updates active nav link exactly once (no second redundant telemetry header rebuild)
    const callsBeforeRoute = renderSpy.mock.calls.length;
    window.location.hash = '#/pollutants';
    window.dispatchEvent(new Event('hashchange'));
    await flushAsync();
    expect(renderSpy.mock.calls.length).toBe(callsBeforeRoute + 1);
    expect(root.querySelector('a[data-route="/pollutants"]')?.getAttribute('aria-current')).toBe('page');

    // Unmount cleans up subscriptions and active route cleanly
    const callsBeforeUnmount = renderSpy.mock.calls.length;
    const cleanupsBeforeUnmount = pageCleanupSpy.mock.calls.length;
    unmount();
    unmount = null;

    expect(pageCleanupSpy.mock.calls.length).toBeGreaterThan(cleanupsBeforeUnmount);

    // Subsequent state changes after unmount must not trigger header renders
    appState.selectCity('tokyo-jp', 'JPN-TYO-SHJ-02');
    appState.setStandard(AQI_STANDARDS.CPCB_NAQI);
    await flushAsync();
    expect(renderSpy.mock.calls.length).toBe(callsBeforeUnmount);
  });
});
