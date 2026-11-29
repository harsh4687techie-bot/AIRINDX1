/**
 * Page 6 — AI Environmental Assistant
 * Grounded in the selected city/station's actual telemetry via apiClient.sendAIMessage().
 * Enforces structured sections (Observed Conditions, Interpretation, Recommendations,
 * Data Limitations), non-medical disclaimer, loading/error/retry/empty states,
 * and zero exposed LLM credentials.
 */

import { apiClient } from '../services/apiClient.js';
import { fetchStationCatalog, normalizeStationRecord } from '../services/telemetryCatalog.js';
import { ENV } from '../config/env.js';
import { appState } from '../state/appState.js';
import { QUICK_PROMPTS } from '../constants/assistantPrompts.js';
import { renderLoadingState, renderErrorState, renderProvenanceStrip } from '../components/States.js';
import { renderIcon } from '../components/Icons.js';
import { escapeHtml, sanitizeUserInput } from '../utils/sanitize.js';
import { getStandardDisplayLabel } from '../utils/formatters.js';
import { runContainerCleanup } from '../utils/lifecycle.js';

const containerLifecycles = new WeakMap();

function disposeActiveView(entry) {
  if (typeof entry?.activeViewCleanup === 'function') {
    const disposeView = entry.activeViewCleanup;
    entry.activeViewCleanup = null;
    disposeView();
  }
}

function renderAssistantCards(conversation) {
  if (!conversation || conversation.length === 0) {
    return `
      <div class="p-8 rounded-2xl bg-pearl-bg border border-border-subtle text-center space-y-2 my-6" data-empty-chat>
        <span class="text-secondary inline-flex justify-center">${renderIcon('psychology_alt', 'w-8 h-8')}</span>
        <h2 class="font-headline-sm text-primary font-bold">Start a Grounded Environmental Inquiry</h2>
        <p class="font-body-sm text-xs text-text-muted max-w-md mx-auto">
          Ask about the attached station's AQI, dominant pollutant, exercise safety, 24-hour trends, or indoor exposure reduction. Responses cite observed simulated figures and do not invent readings.
        </p>
      </div>
    `;
  }

  return conversation
    .map((entry, idx) => {
      if (entry.role === 'user') {
        return `
          <div class="flex items-start justify-end gap-3">
            <div class="max-w-[82%] bg-surface-container-high rounded-2xl rounded-tr-none p-4 shadow-sm">
              <div class="flex items-center justify-between gap-4 mb-1">
                <span class="font-label-micro text-[11px] font-bold text-secondary uppercase">You</span>
                <span class="font-label-micro text-[10px] text-text-muted">${escapeHtml(entry.timeLabel)}</span>
              </div>
              <p class="font-body-md text-sm text-on-surface">${escapeHtml(entry.text)}</p>
            </div>
          </div>
        `;
      }

      if (entry.role === 'error') {
        return `
          <div class="flex items-start gap-3" role="alert">
            <div class="w-9 h-9 rounded-xl bg-error-container text-error flex items-center justify-center flex-shrink-0">
              ${renderIcon('error', 'w-5 h-5')}
            </div>
            <div class="max-w-[88%] bg-surface-white rounded-2xl rounded-tl-none p-4 border border-error/25 shadow-sm space-y-2">
              <p class="font-body-sm text-xs text-error font-semibold">${escapeHtml(entry.message)}</p>
              <button type="button" data-retry-query="${escapeHtml(entry.failedQuery)}" class="ai-retry-btn px-3 py-1 rounded-lg bg-primary text-aqi-good font-label-micro text-xs font-semibold">Retry Query</button>
            </div>
          </div>
        `;
      }

      const s = entry.response.sections;
      const ctx = entry.response.groundedContext;
      return `
        <div class="flex items-start gap-3">
          <div class="w-9 h-9 rounded-xl bg-primary text-aqi-good flex items-center justify-center flex-shrink-0 shadow-sm mt-1">
            ${renderIcon('air', 'w-5 h-5')}
          </div>
          <div class="max-w-[92%] bg-surface-white rounded-2xl rounded-tl-none p-5 border border-border-subtle shadow-sm space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="px-2.5 py-0.5 rounded-full bg-surface-container text-primary font-label-micro text-xs font-semibold">
                Grounded: ${escapeHtml(ctx.city)} (${escapeHtml(ctx.aqi ?? 'N/A')} ${escapeHtml(ctx.standard)})
              </span>
              <button type="button" data-copy-idx="${idx}" aria-label="Copy response" class="ai-copy-btn px-2 py-1 text-text-muted hover:text-primary rounded hover:bg-surface-container-low font-label-micro text-[11px] inline-flex items-center gap-1" title="Copy response">
                ${renderIcon('content_copy', 'w-4 h-4')}
                <span class="ai-copy-label sr-only">Copy</span>
              </button>
            </div>

            <div class="grid grid-cols-1 gap-2.5 text-xs leading-relaxed">
              <div class="p-3 rounded-xl bg-surface-container-low">
                <strong class="font-label-micro uppercase text-secondary block mb-1">1. Observed Conditions</strong>
                <p class="text-on-surface">${escapeHtml(s.observedConditions)}</p>
              </div>
              <div class="p-3 rounded-xl bg-pearl-bg">
                <strong class="font-label-micro uppercase text-primary block mb-1">2. Interpretation</strong>
                <p class="text-on-surface-variant">${escapeHtml(s.interpretation)}</p>
              </div>
              <div class="p-3 rounded-xl bg-pearl-bg">
                <strong class="font-label-micro uppercase text-primary block mb-1">3. Recommendations</strong>
                <p class="text-on-surface-variant">${escapeHtml(s.recommendations)}</p>
              </div>
              <div class="p-3 rounded-xl bg-surface-white border border-border-subtle">
                <strong class="font-label-micro uppercase text-text-muted block mb-1">4. Data Limitations</strong>
                <p class="text-text-muted">${escapeHtml(s.dataLimitations)}</p>
              </div>
            </div>

            <p class="font-label-micro text-[10px] text-text-muted pt-1 border-t border-border-subtle">
              ${escapeHtml(entry.response.disclaimer || 'General environmental info only, not medical advice.')}
            </p>
          </div>
        </div>
      `;
    })
    .join('');
}

function buildAssistantHeaderHtml({ dataType, source, timestamp, stdLabel }) {
  return `
    <div class="flex flex-wrap items-center justify-between gap-4 pb-2">
      <div class="space-y-1">
        <h1 class="font-headline-lg text-headline-md text-primary font-bold tracking-tight">AIRINDX Environmental AI Assistant</h1>
        ${renderProvenanceStrip({
          dataType,
          source,
          timestamp,
          standard: stdLabel,
        })}
      </div>
      <div class="flex items-center gap-2">
        <button type="button" id="aiBackendToggleBtn" class="px-3.5 py-1.5 rounded-full bg-surface-white border border-border-subtle font-label-micro text-xs text-primary hover:bg-surface-container-low shadow-xs">
          Provider: <strong id="aiProviderLabel">${apiClient.useMock ? 'Mock Grounded Engine' : `FastAPI (${escapeHtml(ENV.API_BASE_URL)})`}</strong>
        </button>
      </div>
    </div>
  `;
}

function buildGroundingSidebarHtml({ station, stations, selectedStationId, dataType }) {
  const stationOptions =
    stations.length > 0
      ? stations
          .map(
            (st) =>
              `<option value="${escapeHtml(st.stationId)}" ${
                st.stationId === selectedStationId ? 'selected' : ''
              }>${escapeHtml(st.city)} — ${escapeHtml(st.name)}</option>`
          )
          .join('')
      : '<option value="">No stations available</option>';

  const stationSummaryHtml = station
    ? `
      <div class="p-3.5 bg-surface-container-low rounded-xl space-y-3">
        <div class="flex items-center justify-between">
          <div>
            <span class="font-headline-sm text-base font-bold text-primary block">${escapeHtml(station.city)}</span>
            <span class="font-label-micro text-[11px] text-text-muted">${escapeHtml(station.stationId)}</span>
          </div>
          <div class="text-right">
            <span class="font-telemetry-num-md text-2xl font-bold text-primary">${escapeHtml(station.aqi ?? 'N/A')}</span>
            <span class="font-label-micro text-[10px] block text-secondary uppercase">${escapeHtml(station.category?.label || 'Unavailable')}</span>
          </div>
        </div>
        <div class="grid grid-cols-3 gap-2 text-center">
          <div class="p-2 bg-surface-white rounded-md">
            <span class="font-label-micro text-[10px] text-text-muted block">PM2.5</span>
            <span class="font-label-micro text-xs font-bold text-on-surface">${escapeHtml(station.pollutants?.pm25?.value ?? 'N/A')}</span>
          </div>
          <div class="p-2 bg-surface-white rounded-md">
            <span class="font-label-micro text-[10px] text-text-muted block">PBLH</span>
            <span class="font-label-micro text-xs font-bold text-on-surface">${escapeHtml(typeof station.weather?.pblHeightM === 'number' ? `${station.weather.pblHeightM} m` : 'N/A')}</span>
          </div>
          <div class="p-2 bg-surface-white rounded-md">
            <span class="font-label-micro text-[10px] text-text-muted block">Wind</span>
            <span class="font-label-micro text-xs font-bold text-on-surface">${escapeHtml(typeof station.weather?.windSpeedKmh === 'number' ? `${station.weather.windSpeedKmh} km/h` : 'N/A')}</span>
          </div>
        </div>
      </div>
    `
    : '<p class="text-xs text-error">Station context unavailable.</p>';

  return `
    <aside class="lg:col-span-4 space-y-4">
      <div class="bg-surface-white rounded-2xl p-5 border border-border-subtle shadow-sm space-y-4">
        <div class="flex items-center justify-between">
          <span class="font-title-card text-sm text-primary font-bold">Attached Grounding Station</span>
          <span class="px-2 py-0.5 rounded-full bg-aqi-moderate/20 font-label-micro text-[10px] font-semibold text-on-surface">${escapeHtml(dataType === 'simulated' ? 'Simulated' : 'Live')}</span>
        </div>

        <div>
          <label for="aiStationSelect" class="sr-only">Select Grounding Station</label>
          <select id="aiStationSelect" class="w-full bg-pearl-bg border border-border-subtle rounded-xl px-3 py-2 text-xs text-on-surface disabled:opacity-60" ${stations.length === 0 ? 'disabled' : ''}>
            ${stationOptions}
          </select>
        </div>

        ${stationSummaryHtml}
      </div>

      <div class="p-4 rounded-2xl bg-primary text-white space-y-2 shadow-sm">
        <div class="font-label-micro text-xs text-aqi-good font-bold uppercase">Gemini FastAPI Readiness</div>
        <p class="font-body-sm text-xs text-white/80 leading-relaxed">
          Server-side Gemini reasoning integrates via <code class="text-aqi-good">POST /api/v1/assistant/chat</code> on FastAPI. No API keys are stored in the browser.
        </p>
      </div>
    </aside>
  `;
}

function buildChatWorkspaceHtml({ station, conversation }) {
  return `
    <section class="lg:col-span-8 flex flex-col bg-surface-white rounded-2xl border border-border-subtle shadow-sm min-h-[640px] overflow-hidden">
      <div class="px-6 py-4 bg-surface-white border-b border-border-subtle flex items-center justify-between gap-4">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl bg-primary flex items-center justify-center text-aqi-good">
            ${renderIcon('psychology_alt', 'w-5 h-5')}
          </div>
          <div>
            <h2 class="font-headline-sm text-base text-primary font-bold">AIRINDX Grounded Copilot</h2>
            <p class="font-label-micro text-xs text-text-muted">Context: ${escapeHtml(station?.name || 'Unavailable')}</p>
          </div>
        </div>
        <button type="button" id="aiClearChatBtn" class="px-3 py-1.5 rounded-lg hover:bg-surface-container-low text-text-muted hover:text-primary font-label-micro text-xs flex items-center gap-1">
          ${renderIcon('delete_sweep', 'w-4 h-4')}
          <span>Clear</span>
        </button>
      </div>

      <div id="aiChatThread" class="flex-1 p-6 space-y-5 overflow-y-auto max-h-[520px]">
        ${renderAssistantCards(conversation)}
      </div>

      <div id="aiTypingIndicator" class="hidden px-6 pb-3 items-center gap-2 font-label-micro text-xs text-secondary" role="status" aria-live="polite">
        <span class="w-2 h-2 rounded-full bg-secondary animate-ping"></span>
        <span>Evaluating station telemetry &amp; generating grounded briefing...</span>
      </div>

      <div class="px-6 pt-3 pb-2 border-t border-border-subtle flex items-center gap-2 overflow-x-auto scrollbar-none">
        <span class="font-label-micro text-[10px] text-text-muted uppercase flex-shrink-0">Prompts:</span>
        ${QUICK_PROMPTS.map(
          (q) =>
            `<button type="button" data-ai-prompt="${escapeHtml(q)}" class="ai-quick-prompt px-3 py-1.5 rounded-full font-label-micro text-xs bg-pearl-bg hover:bg-surface-container text-on-surface whitespace-nowrap border border-border-subtle">${escapeHtml(q)}</button>`
        ).join('')}
      </div>

      <div class="p-4 sm:p-6 bg-surface-white space-y-2">
        <form id="aiPromptForm" class="flex items-center bg-pearl-bg rounded-2xl p-2 border border-border-subtle focus-within:border-secondary">
          <label for="aiPromptInput" class="sr-only">Ask AIRINDX Copilot</label>
          <input id="aiPromptInput" type="text" maxlength="600" placeholder="Ask about AQI, pollutant risks, trends, or exposure steps..." class="flex-1 bg-transparent border-0 outline-none px-3 py-2 text-sm text-on-surface placeholder:text-text-muted" />
          <button type="submit" id="aiSendBtn" class="px-4 py-2 rounded-xl bg-primary text-aqi-good font-title-card text-xs font-semibold hover:bg-abyssal-pine transition-colors flex items-center gap-1.5">
            <span>Analyze</span>
            ${renderIcon('send', 'w-4 h-4')}
          </button>
        </form>
        <p class="font-label-micro text-[11px] text-text-muted">
          Disclaimer: Informational environmental guidance only — not personal medical advice.
        </p>
      </div>
    </section>
  `;
}

function createAssistantChatController({ container, stations, isStale }) {
  const threadEl = container.querySelector('#aiChatThread');
  const typingEl = container.querySelector('#aiTypingIndicator');
  const inputEl = container.querySelector('#aiPromptInput');
  const pendingTimers = new Set();
  const buttonTimers = new WeakMap();
  let querySeq = 0;

  const clearPendingTimers = () => {
    pendingTimers.forEach((timerId) => clearTimeout(timerId));
    pendingTimers.clear();
  };

  const isButtonActive = (btn) =>
    !isStale() && Boolean(btn && container.contains(btn) && threadEl?.contains(btn));

  const showCopyFeedback = (btn, labelText) => {
    if (!isButtonActive(btn)) return;
    const lbl = btn.querySelector('.ai-copy-label');
    if (!lbl) return;
    const prevTimer = buttonTimers.get(btn);
    if (prevTimer) {
      clearTimeout(prevTimer);
      pendingTimers.delete(prevTimer);
    }
    lbl.textContent = labelText;
    lbl.classList.remove('sr-only');
    const timerId = setTimeout(() => {
      pendingTimers.delete(timerId);
      buttonTimers.delete(btn);
      if (isStale() || !threadEl?.contains(lbl)) return;
      lbl.textContent = 'Copy';
      lbl.classList.add('sr-only');
    }, 1500);
    pendingTimers.add(timerId);
    buttonTimers.set(btn, timerId);
  };

  const refreshThread = () => {
    if (isStale() || !threadEl) return;
    clearPendingTimers();
    threadEl.innerHTML = renderAssistantCards(appState.getState().aiConversation);
    threadEl.scrollTop = threadEl.scrollHeight;
    bindThreadActions();
  };

  const submitQuery = async (rawText) => {
    if (isStale()) return;
    const clean = sanitizeUserInput(rawText, 600);
    if (!clean) return;
    const qSeq = ++querySeq;

    const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    appState.appendAIMessage({ role: 'user', text: clean, timeLabel: nowLabel });
    refreshThread();

    if (typingEl) {
      typingEl.classList.remove('hidden');
      typingEl.classList.add('flex');
    }

    try {
      const curState = appState.getState();
      const response = await apiClient.sendAIMessage({
        query: clean,
        stationId: curState.selectedStationId,
        standard: curState.aqiStandard,
        history: curState.aiConversation.slice(-6),
      });
      if (isStale() || qSeq !== querySeq) return;

      if (response.status === 'error') {
        appState.appendAIMessage({
          role: 'error',
          message: response.message || 'Assistant could not process request.',
          failedQuery: clean,
        });
      } else {
        appState.appendAIMessage({ role: 'assistant', response });
      }
    } catch (err) {
      if (isStale() || qSeq !== querySeq) return;
      appState.appendAIMessage({
        role: 'error',
        message: err.message || 'Backend unavailable. Retry or switch to local grounded mode.',
        failedQuery: clean,
      });
    } finally {
      if (!isStale() && qSeq === querySeq) {
        if (typingEl) {
          typingEl.classList.add('hidden');
          typingEl.classList.remove('flex');
        }
        refreshThread();
      }
    }
  };

  function bindThreadActions() {
    threadEl?.querySelectorAll('.ai-retry-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        submitQuery(btn.getAttribute('data-retry-query'));
      });
    });

    threadEl?.querySelectorAll('.ai-copy-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-copy-idx'));
        const item = appState.getState().aiConversation[idx];
        const s = item?.response?.sections;
        if (!s) return;

        if (!navigator.clipboard?.writeText) {
          showCopyFeedback(btn, 'Clipboard unavailable');
          return;
        }

        navigator.clipboard
          .writeText(
            `Observed Conditions: ${s.observedConditions}\nInterpretation: ${s.interpretation}\nRecommendations: ${s.recommendations}\nData Limitations: ${s.dataLimitations}`
          )
          .then(() => {
            if (isButtonActive(btn)) showCopyFeedback(btn, 'Copied');
          })
          .catch(() => {
            if (isButtonActive(btn)) showCopyFeedback(btn, 'Copy failed');
          });
      });
    });
  }

  bindThreadActions();

  container.querySelector('#aiPromptForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = inputEl?.value || '';
    if (inputEl) inputEl.value = '';
    submitQuery(val);
  });

  container.querySelectorAll('.ai-quick-prompt').forEach((btn) => {
    btn.addEventListener('click', () => {
      submitQuery(btn.getAttribute('data-ai-prompt'));
    });
  });

  container.querySelector('#aiClearChatBtn')?.addEventListener('click', () => {
    querySeq += 1;
    appState.clearAIConversation();
    if (typingEl) {
      typingEl.classList.add('hidden');
      typingEl.classList.remove('flex');
    }
    refreshThread();
  });

  container.querySelector('#aiStationSelect')?.addEventListener('change', (e) => {
    const st = stations.find((s) => s.stationId === e.target.value);
    if (st) appState.selectStation(st.stationId, st.cityId);
  });

  container.querySelector('#aiBackendToggleBtn')?.addEventListener('click', () => {
    apiClient.setUseMock(!apiClient.useMock);
    const label = container.querySelector('#aiProviderLabel');
    if (label) {
      label.textContent = apiClient.useMock
        ? 'Mock Grounded Engine'
        : `FastAPI (${ENV.API_BASE_URL})`;
    }
  });

  return () => {
    querySeq += 1;
    clearPendingTimers();
  };
}

async function renderAiAssistantView({ container, entry, generation, wasConnected }) {
  const isLifecycleActive = () =>
    entry.generation === generation &&
    entry.disposedGeneration < generation &&
    (!wasConnected || container.isConnected);

  if (!isLifecycleActive()) return;

  disposeActiveView(entry);
  const seq = ++entry.seq;
  let viewDisposed = false;
  const isStale = () => viewDisposed || !isLifecycleActive() || entry.seq !== seq;

  container.innerHTML = renderLoadingState('Synchronizing grounding telemetry for AI Copilot...');
  const state = appState.getState();

  let currentPayload;
  let stationCatalog;
  try {
    [currentPayload, stationCatalog] = await Promise.all([
      apiClient.getCurrentAQI({
        stationId: state.selectedStationId,
        cityId: state.selectedCityId,
        standard: state.aqiStandard,
      }),
      fetchStationCatalog({ client: apiClient, standard: state.aqiStandard }),
    ]);
  } catch (err) {
    if (isStale()) return;
    container.innerHTML = renderErrorState({
      title: 'Unable to Load AI Assistant',
      message: err.message || 'Station context request failed.',
      retryId: 'retryAiBtn',
    });
    container.querySelector('#retryAiBtn')?.addEventListener('click', () => {
      renderAiAssistantView({ container, entry, generation, wasConnected });
    });
    return;
  }

  if (isStale()) return;

  const station = normalizeStationRecord(currentPayload?.station, state.aqiStandard);
  const stations = stationCatalog?.stations || [];
  const dataType = currentPayload?.dataType || station?.dataType || (apiClient.useMock ? 'simulated' : 'live');
  const stdLabel = getStandardDisplayLabel(state.aqiStandard, 'short');

  container.innerHTML = `
    ${buildAssistantHeaderHtml({
      dataType,
      source: station?.source || currentPayload?.source || 'Telemetry Unavailable',
      timestamp: station?.timestamp || currentPayload?.timestamp || '',
      stdLabel,
    })}
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      ${buildGroundingSidebarHtml({
        station,
        stations,
        selectedStationId: state.selectedStationId,
        dataType,
      })}
      ${buildChatWorkspaceHtml({
        station,
        conversation: state.aiConversation,
      })}
    </div>
  `;

  const disposeController = createAssistantChatController({
    container,
    stations,
    isStale,
  });

  entry.activeViewCleanup = () => {
    if (viewDisposed) return;
    viewDisposed = true;
    disposeController();
  };
}

export async function renderAiAssistant(container) {
  runContainerCleanup(container);
  let entry = containerLifecycles.get(container);
  if (!entry) {
    entry = { seq: 0, generation: 0, disposedGeneration: -1, activeViewCleanup: null };
    containerLifecycles.set(container, entry);
  }

  disposeActiveView(entry);
  const generation = ++entry.generation;
  const wasConnected = Boolean(container?.isConnected);

  const cleanup = () => {
    if (entry.generation !== generation || entry.disposedGeneration >= generation) return;
    entry.disposedGeneration = generation;
    entry.seq += 1;
    disposeActiveView(entry);
  };

  await renderAiAssistantView({ container, entry, generation, wasConnected });
  return cleanup;
}
