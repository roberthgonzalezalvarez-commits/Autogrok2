/* ============================================================
   AutoGrok — Popup Controller
   ============================================================ */

(function () {
  'use strict';

  // ==================== DOM REFS ====================
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  // Header
  const statusDot = $('#statusDot');

  // Tabs
  const tabBtns = $$('.tab-btn');
  const tabPanels = $$('.tab-panel');
  const queueBadge = $('#queueBadge');

  // Prompts tab
  const promptsInput = $('#promptsInput');
  const promptCount = $('#promptCount');
  const promptChars = $('#promptChars');
  const btnStart = $('#btnStart');
  const btnPause = $('#btnPause');
  const btnStop = $('#btnStop');
  const progressContainer = $('#progressContainer');
  const progressBar = $('#progressBar');
  const progressText = $('#progressText');
  const countdownText = $('#countdownText');
  const logContainer = $('#logContainer');

  // Queue tab
  const queueList = $('#queueList');
  const btnExportQueue = $('#btnExportQueue');
  const btnClearQueue = $('#btnClearQueue');

  // Config tab
  const cfgInput = $('#cfgInput');
  const cfgSubmit = $('#cfgSubmit');
  const cfgLoader = $('#cfgLoader');
  const cfgResult = $('#cfgResult');
  const cfgDelay = $('#cfgDelay');
  const cfgRetries = $('#cfgRetries');
  const cfgTimeout = $('#cfgTimeout');
  const cfgFolder = $('#cfgFolder');
  const btnSaveConfig = $('#btnSaveConfig');

  // Page tab
  const tabInfoContainer = $('#tabInfoContainer');
  const btnUseTab = $('#btnUseTab');
  const btnDetect = $('#btnDetect');
  const detectedInputs = $('#detectedInputs');
  const detectedInputsList = $('#detectedInputsList');
  const detectedButtons = $('#detectedButtons');
  const detectedButtonsList = $('#detectedButtonsList');

  // Footer
  const footerStatus = $('#footerStatus');

  // ==================== STATE ====================
  let state = {
    tabId: null,
    tabTitle: '',
    tabUrl: '',
    queue: [],       // { id, prompt, status, startedAt, finishedAt, error, retries }
    currentIndex: -1,
    running: false,
    paused: false,
    config: {
      inputSelector: '',
      submitSelector: '',
      loaderSelector: '',
      resultSelector: '',
      delay: 10000,
      retries: 2,
      generationTimeout: 180000,
      downloadFolder: 'AutoGrok_Downloads'
    },
    downloadCounter: 1
  };

  let countdownTimer = null;

  // ==================== INIT ====================
  loadConfig();
  loadState();
  initTabs();
  initPromptCounter();
  initButtons();

  // ==================== TABS ====================
  function initTabs() {
    tabBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        tabBtns.forEach(b => b.classList.remove('active'));
        tabPanels.forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        const panel = $(`#panel-${btn.dataset.tab}`);
        if (panel) panel.classList.add('active');
      });
    });
  }

  // ==================== PROMPT COUNTER ====================
  function initPromptCounter() {
    promptsInput.addEventListener('input', updatePromptCount);
  }

  function updatePromptCount() {
    const lines = getPromptLines();
    promptCount.textContent = lines.length;
    promptChars.textContent = `${promptsInput.value.length} chars`;
  }

  function getPromptLines() {
    return promptsInput.value
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 0);
  }

  // ==================== BUTTONS ====================
  function initButtons() {
    btnStart.addEventListener('click', startQueue);
    btnPause.addEventListener('click', togglePause);
    btnStop.addEventListener('click', stopQueue);
    btnSaveConfig.addEventListener('click', saveConfig);
    btnUseTab.addEventListener('click', useActiveTab);
    btnDetect.addEventListener('click', detectFields);
    btnExportQueue.addEventListener('click', exportQueue);
    btnClearQueue.addEventListener('click', clearQueue);
  }

  // ==================== USE ACTIVE TAB ====================
  function useActiveTab() {
    btnUseTab.disabled = true;
    btnUseTab.textContent = '⏳ Conectando...';

    chrome.runtime.sendMessage({ action: 'SET_TAB' }, (response) => {
      btnUseTab.disabled = false;
      btnUseTab.textContent = '🖥 Usar pestaña activa';

      if (response && response.ok) {
        state.tabId = response.tabId;
        state.tabTitle = response.title || 'Pestaña';
        state.tabUrl = response.url || '';
        updateTabInfo();
        statusDot.classList.add('connected');
        statusDot.title = 'Conectado a pestaña';
        log('ok', `Conectado a: ${state.tabTitle}`);
        saveState();
      } else {
        log('err', 'Error al conectar: ' + (response?.error || 'desconocido'));
      }
    });
  }

  function updateTabInfo() {
    if (state.tabId) {
      const favicon = state.tabUrl ? `https://www.google.com/s2/favicons?domain=${new URL(state.tabUrl).hostname}&sz=32` : '';
      tabInfoContainer.innerHTML = `
        <div class="tab-info fade-in">
          <div class="tab-info-icon">${favicon ? `<img src="${favicon}" width="22" height="22" style="border-radius:4px;">` : '🌐'}</div>
          <div class="tab-info-body">
            <div class="tab-info-title">${escapeHtml(state.tabTitle)}</div>
            <div class="tab-info-url">${escapeHtml(state.tabUrl)}</div>
          </div>
        </div>
      `;
    } else {
      tabInfoContainer.innerHTML = `
        <div class="no-tab">
          <div class="no-tab-icon">🔌</div>
          <div>Ninguna pestaña conectada</div>
        </div>
      `;
    }
  }

  // ==================== DETECT FIELDS ====================
  function detectFields() {
    if (!state.tabId) {
      log('warn', 'Primero conecta una pestaña');
      return;
    }

    btnDetect.disabled = true;
    btnDetect.textContent = '⏳ Escaneando...';

    chrome.runtime.sendMessage({ action: 'DETECT_FIELDS', tabId: state.tabId }, (response) => {
      btnDetect.disabled = false;
      btnDetect.textContent = '🔎 Detectar inputs y botones';

      if (response && response.ok) {
        renderDetectedFields(response.inputs || [], response.buttons || []);
        log('ok', `Detectados: ${response.inputs?.length || 0} inputs, ${response.buttons?.length || 0} botones`);
      } else {
        log('err', 'Error en detección: ' + (response?.error || 'desconocido'));
      }
    });
  }

  function renderDetectedFields(inputs, buttons) {
    if (inputs.length > 0) {
      detectedInputs.style.display = 'block';
      detectedInputsList.innerHTML = inputs.map(inp => `
        <div class="detected-item" data-selector="${escapeAttr(inp.selector)}" data-target="input" title="Click para usar como selector">
          <span class="di-type">${inp.tag}</span>
          <span class="di-info">${escapeHtml(inp.placeholder || inp.id || inp.name || inp.className || '(sin info)')}</span>
          <span class="di-selector">${escapeHtml(inp.selector)}</span>
        </div>
      `).join('');

      detectedInputsList.querySelectorAll('.detected-item').forEach(item => {
        item.addEventListener('click', () => {
          cfgInput.value = item.dataset.selector;
          log('info', `Input selector: ${item.dataset.selector}`);
        });
      });
    } else {
      detectedInputs.style.display = 'none';
    }

    if (buttons.length > 0) {
      detectedButtons.style.display = 'block';
      detectedButtonsList.innerHTML = buttons.map(btn => `
        <div class="detected-item" data-selector="${escapeAttr(btn.selector)}" data-target="button" title="Click para usar como selector">
          <span class="di-type btn-type">BTN</span>
          <span class="di-info">${escapeHtml(btn.text || btn.id || '(sin texto)')}</span>
          <span class="di-selector">${escapeHtml(btn.selector)}</span>
        </div>
      `).join('');

      detectedButtonsList.querySelectorAll('.detected-item').forEach(item => {
        item.addEventListener('click', () => {
          cfgSubmit.value = item.dataset.selector;
          log('info', `Submit selector: ${item.dataset.selector}`);
        });
      });
    } else {
      detectedButtons.style.display = 'none';
    }
  }

  // ==================== QUEUE MANAGEMENT ====================
  function startQueue() {
    const prompts = getPromptLines();
    if (prompts.length === 0) {
      log('warn', 'No hay prompts para procesar');
      return;
    }
    if (!state.tabId) {
      log('warn', 'Primero conecta una pestaña (tab Página)');
      return;
    }

    // Build queue
    state.queue = prompts.map((p, i) => ({
      id: i,
      prompt: p,
      status: 'pending',    // pending | running | done | error
      startedAt: null,
      finishedAt: null,
      error: null,
      retries: 0
    }));
    state.currentIndex = 0;
    state.running = true;
    state.paused = false;
    state.downloadCounter = 1; // Always start naming from 1

    // UI
    btnStart.disabled = true;
    btnPause.disabled = false;
    btnStop.disabled = false;
    btnExportQueue.disabled = false;
    promptsInput.disabled = true;
    progressContainer.classList.add('visible');

    updateQueueBadge();
    renderQueue();
    updateProgress();
    log('info', `Cola iniciada: ${prompts.length} prompts`);
    footerStatus.textContent = 'Ejecutando...';

    saveState();
    
    // Sync state with background
    sendMessage({ 
      action: 'SET_DOWNLOAD_STATE', 
      isRunning: true, 
      folder: state.config.downloadFolder, 
      counter: state.downloadCounter 
    });

    processNext();
  }

  function togglePause() {
    state.paused = !state.paused;
    btnPause.textContent = state.paused ? '▶ Reanudar' : '⏸ Pausar';
    btnPause.className = state.paused ? 'btn btn-success' : 'btn btn-secondary';
    footerStatus.textContent = state.paused ? 'Pausado' : 'Ejecutando...';
    log('info', state.paused ? 'Cola pausada' : 'Cola reanudada');

    if (!state.paused && state.running) {
      processNext();
    }
  }

  function stopQueue() {
    state.running = false;
    state.paused = false;
    clearCountdown();

    btnStart.disabled = false;
    btnPause.disabled = true;
    btnStop.disabled = true;
    promptsInput.disabled = false;
    btnPause.textContent = '⏸ Pausar';
    btnPause.className = 'btn btn-secondary';
    footerStatus.textContent = 'Detenido';

    log('warn', 'Cola detenida por el usuario');
    saveState();
    
    // Sync state with background
    sendMessage({ action: 'SET_DOWNLOAD_STATE', isRunning: false });

    renderQueue();
  }

  // ==================== PROCESS LOOP ====================
  async function processNext() {
    if (!state.running || state.paused) return;

    // Find next pending — scan from 0 to catch retries that were set back to 'pending'
    let nextIdx = -1;
    for (let i = 0; i < state.queue.length; i++) {
      if (state.queue[i].status === 'pending') {
        nextIdx = i;
        break;
      }
    }

    if (nextIdx === -1) {
      // All done
      state.running = false;
      btnStart.disabled = false;
      btnPause.disabled = true;
      btnStop.disabled = true;
      promptsInput.disabled = false;
      footerStatus.textContent = 'Completado ✅';
      log('ok', '🎉 Todos los prompts procesados');
      saveState();
      
      // Sync state with background
      sendMessage({ action: 'SET_DOWNLOAD_STATE', isRunning: false });

      renderQueue();
      return;
    }

    state.currentIndex = nextIdx;
    const item = state.queue[nextIdx];
    item.status = 'running';
    item.startedAt = new Date().toISOString();

    updateProgress();
    renderQueue();
    log('info', `[${nextIdx + 1}/${state.queue.length}] Procesando: "${item.prompt.substring(0, 50)}…"`);

    try {
      // Step 1: Inject prompt
      const injectResult = await sendMessage({
        action: 'INJECT_PROMPT',
        tabId: state.tabId,
        prompt: item.prompt,
        config: state.config
      });

      if (!injectResult || !injectResult.ok) {
        throw new Error(injectResult?.error || 'Injection failed');
      }

      if (injectResult.warning) {
        log('warn', injectResult.warning);
      }

      log('ok', 'Prompt inyectado, esperando generación de video...');

      // Small delay to let Grok start processing before polling
      await new Promise(r => setTimeout(r, 4000));

      // Step 2: Wait for video generation to complete
      const waitResult = await sendMessage({
        action: 'WAIT_RESULT',
        tabId: state.tabId,
        config: {
          ...state.config,
          generationTimeout: state.config.generationTimeout
        }
      });

      if (!waitResult || !waitResult.ok) {
        throw new Error(waitResult?.error || 'Wait failed');
      }

      // Video generation complete
      log('ok', `✅ Video generado en ${Math.round(waitResult.elapsed / 1000)}s (${waitResult.method})`);

      // Step 3: Download the video and WAIT for it to finish
      log('info', '📥 Descargando video...');
      
      // Update background counter BEFORE downloading
      await sendMessage({ 
        action: 'SET_DOWNLOAD_STATE', 
        isRunning: true, 
        folder: state.config.downloadFolder, 
        counter: state.downloadCounter 
      });

      // Wait a bit for the video player to fully render
      await new Promise(r => setTimeout(r, 3000));

      // Try DOWNLOAD_VIDEO (extracts URL + starts download, returns downloadId immediately)
      const downloadResult = await sendMessage({
        action: 'DOWNLOAD_VIDEO',
        tabId: state.tabId
      });

      if (downloadResult && downloadResult.ok && downloadResult.downloadId) {
        // Poll chrome.downloads.search() until the download completes
        log('info', `⏳ Descarga iniciada (ID: ${downloadResult.downloadId}), esperando que termine...`);
        const dlComplete = await waitForDownloadComplete(downloadResult.downloadId, 300000); // 5 min max
        
        if (dlComplete.ok) {
          log('ok', `✅ Video #${state.downloadCounter} descargado completamente`);
          state.downloadCounter++;
          item.status = 'done';
          item.finishedAt = new Date().toISOString();
        } else {
          log('warn', `⚠️ Descarga falló: ${dlComplete.error}`);
          item.status = 'done';
          item.finishedAt = new Date().toISOString();
        }
      } else {
        // Fallback: try clicking the native download button
        log('warn', `Descarga por URL falló: ${downloadResult?.error || 'unknown'}, intentando botón nativo...`);
        
        const clickResult = await sendMessage({
          action: 'CLICK_DOWNLOAD',
          tabId: state.tabId
        });

        if (clickResult && clickResult.ok) {
          log('info', '⏳ Descarga por botón, esperando 20s...');
          state.downloadCounter++;
          await new Promise(r => setTimeout(r, 20000));
          log('ok', '✅ Descarga (botón nativo) probablemente completada');
          item.status = 'done';
          item.finishedAt = new Date().toISOString();
        } else {
          log('warn', '⚠️ No se pudo descargar: ' + (clickResult?.error || 'botón no encontrado'));
          item.status = 'done';
          item.finishedAt = new Date().toISOString();
        }
      }

    } catch (err) {
      item.retries = (item.retries || 0) + 1;
      if (item.retries <= state.config.retries) {
        item.status = 'pending'; // Retry
        log('warn', `Error: ${err.message} — Reintento ${item.retries}/${state.config.retries}`);
      } else {
        item.status = 'error';
        item.error = err.message;
        item.finishedAt = new Date().toISOString();
        log('err', `❌ Error definitivo: ${err.message}`);
      }
    }

    updateProgress();
    renderQueue();
    saveState();

    // Move to next with delay — ONLY after download is complete
    if (state.running && !state.paused) {
      const delay = parseInt(state.config.delay) || 10000;
      log('info', `⏱ Esperando ${delay / 1000}s antes del siguiente prompt...`);
      startCountdown(delay);
      await new Promise(r => setTimeout(r, delay));
      processNext();
    }
  }
  // ==================== WAIT FOR DOWNLOAD COMPLETION ====================
  function waitForDownloadComplete(downloadId, maxWaitMs) {
    return new Promise((resolve) => {
      const startTime = Date.now();
      const pollInterval = 2000; // Check every 2 seconds

      function checkStatus() {
        const elapsed = Date.now() - startTime;
        if (elapsed >= maxWaitMs) {
          resolve({ ok: false, error: `Timeout de descarga (${Math.round(maxWaitMs / 1000)}s)` });
          return;
        }

        chrome.downloads.search({ id: downloadId }, (results) => {
          if (chrome.runtime.lastError || !results || results.length === 0) {
            resolve({ ok: false, error: 'Download not found' });
            return;
          }

          const dl = results[0];
          if (dl.state === 'complete') {
            resolve({ ok: true, filename: dl.filename, fileSize: dl.fileSize });
          } else if (dl.state === 'interrupted') {
            resolve({ ok: false, error: `Download interrupted: ${dl.error || 'unknown'}` });
          } else {
            // Still in progress, poll again
            setTimeout(checkStatus, pollInterval);
          }
        });
      }

      // Start checking after a short delay
      setTimeout(checkStatus, 1000);
    });
  }

  // ==================== MESSAGE HELPER ====================
  function sendMessage(msg) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        resolve({ ok: false, error: 'Timeout: background no respondió en 200s' });
      }, 200000);

      try {
        chrome.runtime.sendMessage(msg, (response) => {
          clearTimeout(timeout);
          if (chrome.runtime.lastError) {
            console.warn('[AutoGrok] sendMessage error:', chrome.runtime.lastError.message);
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(response || { ok: false, error: 'Respuesta vacía del background' });
        });
      } catch (err) {
        clearTimeout(timeout);
        resolve({ ok: false, error: err.message });
      }
    });
  }

  // ==================== COUNTDOWN ====================
  function startCountdown(ms) {
    clearCountdown();
    let remaining = ms;
    countdownText.textContent = `⏱ ${Math.ceil(remaining / 1000)}s`;

    countdownTimer = setInterval(() => {
      remaining -= 1000;
      if (remaining <= 0) {
        clearCountdown();
      } else {
        countdownText.textContent = `⏱ ${Math.ceil(remaining / 1000)}s`;
      }
    }, 1000);
  }

  function clearCountdown() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    countdownText.textContent = '';
  }

  // ==================== PROGRESS ====================
  function updateProgress() {
    const total = state.queue.length;
    const done = state.queue.filter(q => q.status === 'done' || q.status === 'error').length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    progressBar.style.width = `${pct}%`;
    progressText.textContent = `${done} / ${total}`;
    updateQueueBadge();
  }

  function updateQueueBadge() {
    const pending = state.queue.filter(q => q.status === 'pending' || q.status === 'running').length;
    if (pending > 0) {
      queueBadge.style.display = 'inline';
      queueBadge.textContent = pending;
    } else {
      queueBadge.style.display = 'none';
    }
  }

  // ==================== QUEUE RENDERING ====================
  function renderQueue() {
    if (state.queue.length === 0) {
      queueList.innerHTML = `
        <div class="queue-empty">
          <div class="empty-icon">📭</div>
          <div>No hay prompts en la cola</div>
        </div>
      `;
      return;
    }

    queueList.innerHTML = state.queue.map((item, i) => {
      const statusIcon = {
        pending: '⏳',
        running: '⚡',
        done: '✅',
        error: '❌'
      }[item.status] || '⏳';

      const statusClass = item.status;
      const time = item.startedAt
        ? new Date(item.startedAt).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        : '';
      const duration = (item.startedAt && item.finishedAt)
        ? `${Math.round((new Date(item.finishedAt) - new Date(item.startedAt)) / 1000)}s`
        : '';
      const errorText = item.error ? ` — ${item.error}` : '';

      return `
        <div class="queue-item ${statusClass} fade-in" data-idx="${i}">
          <div class="qi-status">${statusIcon}</div>
          <div class="qi-body">
            <div class="qi-text" title="${escapeAttr(item.prompt)}">${escapeHtml(item.prompt)}</div>
            <div class="qi-meta">${time}${duration ? ` · ${duration}` : ''}${item.retries > 0 ? ` · R:${item.retries}` : ''}${errorText}</div>
          </div>
          <div class="qi-actions">
            ${item.status === 'error' ? `<button class="qi-btn" data-action="retry" data-idx="${i}" title="Reintentar">🔄</button>` : ''}
            ${item.status === 'pending' ? `<button class="qi-btn" data-action="skip" data-idx="${i}" title="Omitir">⏭</button>` : ''}
          </div>
        </div>
      `;
    }).join('');

    // Action buttons
    queueList.querySelectorAll('.qi-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const idx = parseInt(btn.dataset.idx);
        const action = btn.dataset.action;

        if (action === 'retry' && state.queue[idx]) {
          state.queue[idx].status = 'pending';
          state.queue[idx].error = null;
          state.queue[idx].retries = 0;
          renderQueue();
          log('info', `Prompt #${idx + 1} marcado para reintento`);
        } else if (action === 'skip' && state.queue[idx]) {
          state.queue[idx].status = 'done';
          state.queue[idx].finishedAt = new Date().toISOString();
          renderQueue();
          updateProgress();
          log('warn', `Prompt #${idx + 1} omitido`);
        }
        saveState();
      });
    });

    // Scroll active into view
    const activeItem = queueList.querySelector('.queue-item.running');
    if (activeItem) {
      activeItem.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function clearQueue() {
    if (state.running && !state.paused) {
      log('warn', 'No puedes borrar la cola mientras está en ejecución');
      return;
    }
    state.queue = [];
    state.currentIndex = -1;
    renderQueue();
    updateProgress();
    saveState();
    log('info', '🗑️ Cola borrada');
  }

  // ==================== EXPORT ====================
  function exportQueue() {
    const data = {
      exportedAt: new Date().toISOString(),
      config: state.config,
      queue: state.queue.map(q => ({
        prompt: q.prompt,
        status: q.status,
        startedAt: q.startedAt,
        finishedAt: q.finishedAt,
        error: q.error,
        retries: q.retries
      }))
    };

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `autogrok-queue-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);

    log('ok', 'Cola exportada a JSON');
  }

  // ==================== CONFIG ====================
  function loadConfig() {
    chrome.storage.local.get('ag_config', (result) => {
      if (result.ag_config) {
        state.config = { ...state.config, ...result.ag_config };
      }
      applyConfigToUI();
    });
  }

  function applyConfigToUI() {
    cfgInput.value = state.config.inputSelector || '';
    cfgSubmit.value = state.config.submitSelector || '';
    cfgLoader.value = state.config.loaderSelector || '';
    cfgResult.value = state.config.resultSelector || '';
    cfgDelay.value = state.config.delay || 10000;
    cfgRetries.value = state.config.retries ?? 2;
    cfgTimeout.value = (state.config.generationTimeout || 180000) / 1000;
    cfgFolder.value = state.config.downloadFolder || 'AutoGrok_Downloads';
  }

  function saveConfig() {
    state.config.inputSelector = cfgInput.value.trim();
    state.config.submitSelector = cfgSubmit.value.trim();
    state.config.loaderSelector = cfgLoader.value.trim();
    state.config.resultSelector = cfgResult.value.trim();
    state.config.delay = parseInt(cfgDelay.value) || 10000;
    state.config.retries = parseInt(cfgRetries.value) || 2;
    state.config.generationTimeout = (parseInt(cfgTimeout.value) || 180) * 1000;
    state.config.downloadFolder = cfgFolder.value.trim() || 'AutoGrok_Downloads';

    chrome.storage.local.set({ ag_config: state.config }, () => {
      log('ok', 'Configuración guardada');
      btnSaveConfig.textContent = '✅ Guardado';
      setTimeout(() => { btnSaveConfig.textContent = '💾 Guardar configuración'; }, 1500);
    });
  }

  // ==================== PERSIST STATE ====================
  function saveState() {
    chrome.storage.local.set({
      ag_state: {
        tabId: state.tabId,
        tabTitle: state.tabTitle,
        tabUrl: state.tabUrl,
        queue: state.queue,
        currentIndex: state.currentIndex,
        running: false, // Don't resume automatically
        paused: false,
        downloadCounter: state.downloadCounter
      }
    });
  }

  function loadState() {
    chrome.storage.local.get('ag_state', (result) => {
      if (result.ag_state) {
        const s = result.ag_state;
        state.tabId = s.tabId || null;
        state.tabTitle = s.tabTitle || '';
        state.tabUrl = s.tabUrl || '';
        state.queue = s.queue || [];
        state.downloadCounter = s.downloadCounter || 1;

        if (state.tabId) {
          statusDot.classList.add('connected');
          updateTabInfo();
        }

        if (state.queue.length > 0) {
          renderQueue();
          updateProgress();
          progressContainer.classList.add('visible');
          btnExportQueue.disabled = false;
        }
      }
    });
  }

  // ==================== LOGGING ====================
  function log(type, message) {
    const time = new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const classMap = { ok: 'log-ok', err: 'log-err', info: 'log-info', warn: 'log-warn' };
    const line = document.createElement('div');
    line.className = `log-line ${classMap[type] || 'log-info'}`;
    line.innerHTML = `<span class="log-time">${time}</span><span class="log-msg">${escapeHtml(message)}</span>`;
    logContainer.appendChild(line);
    logContainer.scrollTop = logContainer.scrollHeight;

    // Keep max 100 lines
    while (logContainer.children.length > 100) {
      logContainer.removeChild(logContainer.firstChild);
    }
  }

  // ==================== HELPERS ====================
  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function escapeAttr(str) {
    return str.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

})();
