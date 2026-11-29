import './styles/main.css';
import { renderNavbar, bindNavbarEvents } from './components/Navbar.js';
import { renderFooter } from './components/Footer.js';
import { createRouter, normalizeRoute } from './router.js';
import { appState } from './state/appState.js';
import { fetchNavbarTelemetry } from './services/telemetryCatalog.js';
import { runContainerCleanup, registerContainerCleanup } from './utils/lifecycle.js';

// Lazy-load page modules so heavy views (e.g. Three.js) load only when needed
const PAGE_ROUTES = {
  '/': async (container) => {
    const { renderLiveDashboard } = await import('./pages/liveDashboard.js');
    return renderLiveDashboard(container);
  },
  '/explore-map': async (container) => {
    const { renderExploreMap } = await import('./pages/exploreMap.js');
    return renderExploreMap(container);
  },
  '/pollutants': async (container) => {
    const { renderPollutants } = await import('./pages/pollutants.js');
    return renderPollutants(container);
  },
  '/history': async (container) => {
    const { renderHistoricalAnalysis } = await import('./pages/historicalAnalysis.js');
    return renderHistoricalAnalysis(container);
  },
  '/weather': async (container) => {
    const { renderWeather } = await import('./pages/weather.js');
    return renderWeather(container);
  },
  '/ai-assistant': async (container) => {
    const { renderAiAssistant } = await import('./pages/aiAssistant.js');
    return renderAiAssistant(container);
  },
  '/comparison': async (container) => {
    const { renderCityComparison } = await import('./pages/cityComparison.js');
    return renderCityComparison(container);
  },
};

function buildHeaderKey({ path, state, context }) {
  const st = context.station;
  const cityIds = (context.cities || []).map((c) => c.cityId).join(',');
  return [
    path,
    state.selectedCityId,
    state.selectedStationId,
    state.aqiStandard,
    context.status,
    context.dataType,
    st?.stationId || '',
    st?.city || '',
    st?.aqi ?? '',
    st?.category?.hex || '',
    cityIds,
  ].join('|');
}

export function mountApp(root = typeof document !== 'undefined' ? document.getElementById('app') : null, { routes = PAGE_ROUTES } = {}) {
  if (!root) return null;

  let destroyed = false;
  let activePath = normalizeRoute(window.location.hash);
  let lastHeaderPath = activePath;
  let lastHeaderKey = '';
  let lastTelemetryKey = '';
  let navbarSeq = 0;
  let navbarContext = {
    station: null,
    cities: [],
    dataType: 'simulated',
    status: 'loading',
  };

  root.innerHTML = `
    <a href="#page-content" class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-primary focus:text-aqi-good focus:font-title-card focus:text-xs">
      Skip to main content
    </a>
    ${renderNavbar({ currentPath: activePath, ...navbarContext })}
    <main id="page-content" tabindex="-1" class="w-full pt-28 pb-16 px-4 sm:px-6 lg:px-8 max-w-[1600px] mx-auto space-y-8 focus:outline-none"></main>
    ${renderFooter()}
  `;

  bindNavbarEvents(root, { cities: navbarContext.cities });
  lastHeaderKey = buildHeaderKey({ path: activePath, state: appState.getState(), context: navbarContext });
  const pageContainer = root.querySelector('#page-content');

  const replaceHeaderIfChanged = ({ closeDrawer = false } = {}) => {
    if (destroyed) return;
    const nextKey = buildHeaderKey({ path: activePath, state: appState.getState(), context: navbarContext });
    if (nextKey === lastHeaderKey) return;

    const headerEl = root.querySelector('header');
    if (!headerEl) return;
    const wasDrawerOpen =
      !closeDrawer && !headerEl.querySelector('#mobileNavDrawer')?.classList.contains('hidden');
    const tmp = document.createElement('div');
    tmp.innerHTML = renderNavbar({ currentPath: activePath, ...navbarContext });
    const nextHeader = tmp.firstElementChild;
    if (nextHeader) {
      if (wasDrawerOpen) {
        nextHeader.querySelector('#mobileNavDrawer')?.classList.remove('hidden');
        nextHeader.querySelector('#mobileNavToggleBtn')?.setAttribute('aria-expanded', 'true');
      }
      headerEl.replaceWith(nextHeader);
      bindNavbarEvents(root, { cities: navbarContext.cities });
      lastHeaderKey = nextKey;
    }
  };

  const syncNavbar = async () => {
    const s = appState.getState();
    const telemetryKey = `${s.selectedCityId}|${s.selectedStationId}|${s.aqiStandard}`;
    if (telemetryKey === lastTelemetryKey && navbarContext.status === 'ready') {
      return;
    }

    const seq = ++navbarSeq;
    const res = await fetchNavbarTelemetry({
      stationId: s.selectedStationId,
      cityId: s.selectedCityId,
      standard: s.aqiStandard,
    });
    if (destroyed || seq !== navbarSeq) return;

    lastTelemetryKey = telemetryKey;
    navbarContext = {
      ...navbarContext,
      station: res.station,
      cities: res.cities.length > 0 ? res.cities : res.status === 'error' ? navbarContext.cities : [],
      dataType: res.dataType,
      status: res.status,
    };
    replaceHeaderIfChanged();
  };

  const router = createRouter({
    routes,
    onRender: async (path, pageRenderer, isCurrent) => {
      if (destroyed) return null;
      const routeChanged = path !== lastHeaderPath;
      activePath = path;
      lastHeaderPath = path;
      runContainerCleanup(pageContainer);
      replaceHeaderIfChanged({ closeDrawer: routeChanged });
      syncNavbar();

      const cleanup = await pageRenderer(pageContainer);
      if (destroyed || !isCurrent()) {
        if (typeof cleanup === 'function') cleanup();
        return null;
      }
      if (typeof cleanup === 'function') {
        registerContainerCleanup(pageContainer, cleanup);
      }
      return () => runContainerCleanup(pageContainer);
    },
  });

  let prevCityId = appState.getState().selectedCityId;
  let prevStationId = appState.getState().selectedStationId;
  let prevStandard = appState.getState().aqiStandard;

  const unsubscribe = appState.subscribe((next) => {
    if (destroyed) return;
    const coreChanged =
      next.selectedCityId !== prevCityId ||
      next.selectedStationId !== prevStationId ||
      next.aqiStandard !== prevStandard;

    if (coreChanged) {
      prevCityId = next.selectedCityId;
      prevStationId = next.selectedStationId;
      prevStandard = next.aqiStandard;
      router.renderRoute();
    }
  });

  router.start();

  return () => {
    if (destroyed) return;
    destroyed = true;
    navbarSeq += 1;
    unsubscribe();
    router.destroy();
    runContainerCleanup(pageContainer);
  };
}

mountApp();
