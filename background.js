/* ============================================================
   AutoGrok — Background Service Worker (Manifest V3)
   Optimized for Grok Video generation + generic fallback
   ============================================================ */

// ---------- state ----------
let activeTabId = null;

// Allow users to open the side panel by clicking on the action toolbar icon
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error(error));

// ---------- STATE FOR DOWNLOAD INTERCEPTION ----------
let currentDownloadFolder = 'AutoGrok_Downloads';
let currentDownloadCounter = 1;
let isQueueRunning = false;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.action) {
    case 'SET_TAB':
      handleSetTab(msg, sendResponse);
      return true;

    case 'INJECT_PROMPT':
      handleInjectPrompt(msg, sendResponse);
      return true;

    case 'WAIT_RESULT':
      handleWaitResult(msg, sendResponse);
      return true;

    case 'DETECT_FIELDS':
      handleDetectFields(msg, sendResponse);
      return true;

    case 'CLICK_DOWNLOAD':
      handleClickDownload(msg, sendResponse);
      return true;

    case 'SET_DOWNLOAD_STATE':
      isQueueRunning = msg.isRunning;
      currentDownloadFolder = msg.folder;
      currentDownloadCounter = msg.counter;
      sendResponse({ ok: true });
      return true;

    case 'DOWNLOAD_VIDEO':
      handleDownloadVideo(msg, sendResponse);
      return true;
  }
});

// Intercept ALL downloads during queue to rename them into the folder
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (isQueueRunning) {
    const ext = item.filename.includes('.webm') ? 'webm' : 'mp4';
    const filename = `${currentDownloadFolder}/${currentDownloadCounter}.${ext}`;
    suggest({ filename: filename, conflictAction: 'uniquify' });
  } else {
    suggest({});
  }
});

// ---------- DOWNLOAD_VIDEO: Extract URL + start download, return immediately ----------
function handleDownloadVideo(msg, sendResponse) {
  const tabId = msg.tabId || activeTabId;
  if (!tabId) { sendResponse({ ok: false, error: 'No target tab set' }); return; }

  chrome.scripting.executeScript({
    target: { tabId },
    func: extractVideoUrl
  }).then(r => {
    const result = r?.[0]?.result;
    if (!result || !result.ok || !result.url) {
      sendResponse({ ok: false, error: result?.error || 'No video URL found on page' });
      return;
    }

    const videoUrl = result.url;

    // Start download — onDeterminingFilename will handle naming into the folder
    chrome.downloads.download({
      url: videoUrl,
      conflictAction: 'uniquify'
    }, (downloadId) => {
      if (chrome.runtime.lastError || !downloadId) {
        sendResponse({ ok: false, error: chrome.runtime.lastError?.message || 'Download failed to start' });
        return;
      }
      // Return immediately with downloadId — popup will poll for completion
      sendResponse({ ok: true, downloadId: downloadId, started: true });
    });
  }).catch(e => sendResponse({ ok: false, error: e.message }));
}

// Function injected into page to extract the latest video URL
function extractVideoUrl() {
  try {
    const doc = document;
    // Scroll to bottom to ensure latest content visible
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });

    // Strategy 1: Find video elements with src
    const videos = Array.from(doc.querySelectorAll('video'));
    for (let i = videos.length - 1; i >= 0; i--) {
      const v = videos[i];
      const src = v.src || v.querySelector('source')?.src || v.currentSrc;
      if (src && (src.includes('.mp4') || src.includes('.webm') || src.includes('blob:') === false)) {
        // Skip blob URLs, we need actual URLs
        if (!src.startsWith('blob:')) {
          return { ok: true, url: src, method: 'video_element' };
        }
      }
    }

    // Strategy 2: Find download links
    const links = Array.from(doc.querySelectorAll('a[href*=".mp4"], a[href*=".webm"], a[download]'));
    for (let i = links.length - 1; i >= 0; i--) {
      const href = links[i].href;
      if (href && !href.startsWith('blob:')) {
        return { ok: true, url: href, method: 'download_link' };
      }
    }

    // Strategy 3: Check video elements for non-blob sources more broadly
    for (let i = videos.length - 1; i >= 0; i--) {
      const v = videos[i];
      const sources = v.querySelectorAll('source');
      for (const s of sources) {
        if (s.src && !s.src.startsWith('blob:')) {
          return { ok: true, url: s.src, method: 'source_element' };
        }
      }
    }

    // Strategy 4: If we have blob URLs, try to get the video via the download button's behavior
    // Click the native download button and return that we need fallback
    for (let i = videos.length - 1; i >= 0; i--) {
      const v = videos[i];
      const src = v.src || v.querySelector('source')?.src || v.currentSrc;
      if (src) {
        return { ok: true, url: src, method: 'blob_fallback', isBlob: src.startsWith('blob:') };
      }
    }

    return { ok: false, error: 'No video URL found on page' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ---------- SET_TAB ----------
function handleSetTab(msg, sendResponse) {
  if (msg.tabId) {
    activeTabId = msg.tabId;
    sendResponse({ ok: true, tabId: activeTabId });
  } else {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        activeTabId = tabs[0].id;
        sendResponse({ ok: true, tabId: activeTabId, title: tabs[0].title, url: tabs[0].url });
      } else {
        sendResponse({ ok: false, error: 'No active tab found' });
      }
    });
  }
}

// ---------- INJECT_PROMPT ----------
function handleInjectPrompt(msg, sendResponse) {
  const tabId = msg.tabId || activeTabId;
  if (!tabId) { sendResponse({ ok: false, error: 'No target tab set' }); return; }

  chrome.scripting.executeScript({
    target: { tabId },
    func: injectPromptOnPage,
    args: [msg.prompt, msg.config || {}]
  }).then(r => sendResponse(r?.[0]?.result || { ok: false, error: 'No result' }))
    .catch(e => sendResponse({ ok: false, error: e.message }));
}

// ---------- WAIT_RESULT ----------
function handleWaitResult(msg, sendResponse) {
  const tabId = msg.tabId || activeTabId;
  if (!tabId) { sendResponse({ ok: false, error: 'No target tab set' }); return; }

  const config = msg.config || {};

  chrome.scripting.executeScript({
    target: { tabId },
    func: waitResultOnPage,
    args: [config, config.generationTimeout || 180000]
  }).then(r => sendResponse(r?.[0]?.result || { ok: false, error: 'No result' }))
    .catch(e => sendResponse({ ok: false, error: e.message }));
}

// ---------- DETECT_FIELDS ----------
function handleDetectFields(msg, sendResponse) {
  const tabId = msg.tabId || activeTabId;
  if (!tabId) { sendResponse({ ok: false, error: 'No target tab set' }); return; }

  chrome.scripting.executeScript({
    target: { tabId },
    func: detectFieldsOnPage,
    args: []
  }).then(r => sendResponse(r?.[0]?.result || { ok: false, error: 'No result' }))
    .catch(e => sendResponse({ ok: false, error: e.message }));
}

// ---------- CLICK_DOWNLOAD (kept as fallback) ----------
function handleClickDownload(msg, sendResponse) {
  const tabId = msg.tabId || activeTabId;
  if (!tabId) { sendResponse({ ok: false, error: 'No target tab set' }); return; }

  chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
      const doc = document;

      let btns = Array.from(doc.querySelectorAll(
        'button[aria-label*="ownload"], button[aria-label*="escarga"], button[aria-label*="Download"], a[download], a[href*=".mp4"][download], a[href*=".webm"][download]'
      ));

      if (btns.length === 0) {
        const videos = Array.from(doc.querySelectorAll('video'));
        for (const video of videos.reverse()) {
          let container = video.parentElement;
          for (let depth = 0; depth < 5 && container; depth++) {
            const containerBtns = Array.from(container.querySelectorAll('button'));
            const dlBtn = containerBtns.find(b => {
              const label = (b.getAttribute('aria-label') || b.textContent || '').toLowerCase();
              return label.includes('download') || label.includes('descarga') || label.includes('save');
            });
            if (dlBtn) { btns = [dlBtn]; break; }
            container = container.parentElement;
          }
          if (btns.length > 0) break;
        }
      }

      if (btns.length > 0) {
        const targetBtn = btns[btns.length - 1];
        targetBtn.scrollIntoView({ block: 'center' });
        targetBtn.click();
        targetBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, view: window }));
        return { ok: true, method: 'native_click', count: btns.length };
      }
      return { ok: false, error: 'No download button found' };
    }
  }).then(r => sendResponse(r?.[0]?.result || { ok: false, error: 'No result' }))
    .catch(e => sendResponse({ ok: false, error: e.message }));
}


/* ====================================================================
   INJECT PROMPT
   ==================================================================== */
function injectPromptOnPage(prompt, config) {
  function _deepQuery(root, selector) {
    if (!root) return null;
    let el = root.querySelector(selector);
    if (el) return el;
    const walk = (node) => {
      if (node.shadowRoot) {
        el = node.shadowRoot.querySelector(selector);
        if (el) return el;
        for (const child of node.shadowRoot.querySelectorAll('*')) {
          const found = walk(child);
          if (found) return found;
        }
      }
      for (const child of node.querySelectorAll('*')) {
        if (child.shadowRoot) {
          const found = walk(child);
          if (found) return found;
        }
      }
      return null;
    };
    return walk(root);
  }

  function _deepQueryAll(root, selector) {
    const results = [];
    if (!root) return results;
    results.push(...root.querySelectorAll(selector));
    const walk = (node) => {
      if (node.shadowRoot) {
        results.push(...node.shadowRoot.querySelectorAll(selector));
        for (const child of node.shadowRoot.querySelectorAll('*')) { walk(child); }
      }
      for (const child of node.querySelectorAll('*')) {
        if (child.shadowRoot) walk(child);
      }
    };
    walk(root);
    return results;
  }

  function _findByText(root, tag, texts) {
    const all = _deepQueryAll(root, tag);
    for (const el of all) {
      const t = (el.textContent || el.innerText || '').trim().toLowerCase();
      for (const text of texts) {
        if (t.includes(text.toLowerCase())) return el;
      }
    }
    return null;
  }

  try {
    const doc = document;

    // --- 1. Find input element ---
    let input = null;
    const inputSelector = config.inputSelector || '';

    if (inputSelector) {
      input = _deepQuery(doc, inputSelector);
    }

    if (!input) {
      input = _deepQuery(doc, 'textarea[placeholder*="Grok"]');
      if (!input) input = _deepQuery(doc, 'textarea[placeholder*="Ask"]');
      if (!input) input = _deepQuery(doc, 'textarea[placeholder*="Prompt"]');
      if (!input) input = _deepQuery(doc, 'div[contenteditable="true"]');
      if (!input) input = _deepQuery(doc, 'textarea:not([readonly]):not([disabled])');
      if (!input) input = _deepQuery(doc, 'input[type="text"]:not([readonly]):not([disabled])');
    }

    if (!input) {
      return { ok: false, error: 'No se encontró campo de texto en la página' };
    }

    // --- 2. Set value with React compatibility ---
    if (input.getAttribute('contenteditable') === 'true') {
      input.textContent = '';
      input.focus();
      input.textContent = prompt;
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    } else {
      const proto = input.tagName === 'TEXTAREA'
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

      if (nativeSetter) {
        nativeSetter.call(input, '');
        input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        nativeSetter.call(input, prompt);
        input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, composed: true }));
        input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, composed: true }));
      } else {
        input.value = '';
        input.value = prompt;
        input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      }
      input.focus();
    }

    // --- 3. Find and click submit button after short delay ---
    return new Promise((resolve) => {
      setTimeout(() => {
        let btn = null;
        const btnSelector = config.submitSelector || '';

        if (btnSelector) {
          btn = _deepQuery(doc, btnSelector);
        }

        if (!btn && input) {
          const form = input.closest('form');
          if (form) {
            btn = form.querySelector('button[type="submit"]') || form.querySelector('button');
          }
          if (!btn) {
            const parent = input.parentElement;
            if (parent) {
              btn = parent.querySelector('button');
            }
          }
        }

        if (!btn) {
          btn = _deepQuery(doc, 'button[aria-label*="Grok"], button[aria-label*="Send"], button[aria-label*="Submit"], button[type="submit"]');
        }

        if (!btn) {
          btn = _findByText(doc, 'button', ['Grok', 'Send', 'Enviar', 'Submit']);
        }

        if (btn) {
          btn.scrollIntoView({ block: 'center' });
          btn.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, view: window }));
        } else if (input) {
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, composed: true }));
        }

        if (btn) {
          resolve({ ok: true, inputFound: true, buttonClicked: true, buttonText: (btn.textContent || '').trim().substring(0, 40) });
        } else {
          resolve({ ok: true, inputFound: true, buttonClicked: false, warning: 'Botón de envío no encontrado (se intentó presionar Enter)' });
        }
      }, 500);
    });
  } catch (err) {
    return { ok: false, error: err.message };
  }
}


/* ====================================================================
   WAIT RESULT — polls for generation completion (Optimized for Video)
   ==================================================================== */
function waitResultOnPage(config, timeout) {
  function _deepQueryAll(root, selector) {
    const results = [];
    if (!root) return results;
    results.push(...root.querySelectorAll(selector));
    const walk = (node) => {
      if (node.shadowRoot) {
        results.push(...node.shadowRoot.querySelectorAll(selector));
        for (const child of node.shadowRoot.querySelectorAll('*')) { walk(child); }
      }
      for (const child of node.querySelectorAll('*')) {
        if (child.shadowRoot) walk(child);
      }
    };
    walk(root);
    return results;
  }

  function _deepQuery(root, selector) {
    if (!root) return null;
    let el = root.querySelector(selector);
    if (el) return el;
    const walk = (node) => {
      if (node.shadowRoot) {
        el = node.shadowRoot.querySelector(selector);
        if (el) return el;
        for (const child of node.shadowRoot.querySelectorAll('*')) {
          const found = walk(child);
          if (found) return found;
        }
      }
      for (const child of node.querySelectorAll('*')) {
        if (child.shadowRoot) {
          const found = walk(child);
          if (found) return found;
        }
      }
      return null;
    };
    return walk(root);
  }

  return new Promise((resolve) => {
    const startTime = Date.now();
    const pollInterval = 1500;
    const loaderSelector = config.loaderSelector || '';
    const doc = document;

    // Track existing video state to detect NEW content
    const initialVideoCount = _deepQueryAll(doc, 'video').length;
    const initialVideoSrcs = new Set(
      Array.from(_deepQueryAll(doc, 'video'))
        .map(el => el.src || el.querySelector('source')?.src)
        .filter(Boolean)
    );
    const initialDownloadHrefs = new Set(
      Array.from(_deepQueryAll(doc, 'a[href*=".mp4"], a[href*=".webm"]'))
        .map(a => a.href)
        .filter(Boolean)
    );

    let loaderWasVisible = false;
    if (loaderSelector) {
      const loader = _deepQuery(doc, loaderSelector);
      if (loader && (loader.offsetParent !== null || getComputedStyle(loader).display !== 'none')) {
        loaderWasVisible = true;
      }
    }

    const genericLoaders = _deepQueryAll(doc, '[class*="spinner"], [class*="loading"], [class*="progress"], [class*="generating"], [class*="Spinner"], [class*="Loading"]');
    if (genericLoaders.length > 0) loaderWasVisible = true;

    let consecutiveStableChecks = 0;

    function poll() {
      const elapsed = Date.now() - startTime;

      if (elapsed >= timeout) {
        resolve({ ok: false, error: 'Timeout de generación de video', elapsed });
        return;
      }

      // Check 1: Loader disappeared (custom selector)
      if (loaderSelector) {
        const loader = _deepQuery(doc, loaderSelector);
        const isVisible = loader && (loader.offsetParent !== null || getComputedStyle(loader).display !== 'none');
        if (loaderWasVisible && !isVisible) {
          setTimeout(() => resolve({ ok: true, method: 'loader_disappeared', elapsed: Date.now() - startTime }), 2000);
          return;
        }
        if (isVisible) loaderWasVisible = true;
      }

      // Check 2: More video elements than before
      const currentVideos = Array.from(_deepQueryAll(doc, 'video'));
      if (currentVideos.length > initialVideoCount) {
        const newestVideo = currentVideos[currentVideos.length - 1];
        const newSrc = newestVideo.src || newestVideo.querySelector('source')?.src || '';
        if (newSrc && !initialVideoSrcs.has(newSrc)) {
          setTimeout(() => resolve({ ok: true, method: 'new_video_element', elapsed: Date.now() - startTime }), 2000);
          return;
        }
      }

      // Check 3: Existing video elements with NEW src
      const newSrcs = currentVideos
        .map(v => v.src || v.querySelector('source')?.src)
        .filter(src => src && !initialVideoSrcs.has(src));
      if (newSrcs.length > 0) {
        setTimeout(() => resolve({ ok: true, method: 'new_video_src', elapsed: Date.now() - startTime }), 2000);
        return;
      }

      // Check 4: New download links
      const downloadLinks = Array.from(_deepQueryAll(doc, 'a[href*=".mp4"], a[href*=".webm"]'));
      const newDownloads = downloadLinks
        .map(a => a.href)
        .filter(href => href && !initialDownloadHrefs.has(href));
      if (newDownloads.length > 0) {
        setTimeout(() => resolve({ ok: true, method: 'new_download_link', elapsed: Date.now() - startTime }), 2000);
        return;
      }

      // Check 5: Generic loaders disappeared after being visible
      if (loaderWasVisible && elapsed > 5000) {
        const currentLoaders = _deepQueryAll(doc, '[class*="spinner"], [class*="loading"], [class*="progress"], [class*="generating"], [class*="Spinner"], [class*="Loading"]');
        const visibleLoaders = currentLoaders.filter(el => {
          try { return el.offsetParent !== null || getComputedStyle(el).display !== 'none'; }
          catch(e) { return false; }
        });
        if (visibleLoaders.length === 0) {
          consecutiveStableChecks++;
          if (consecutiveStableChecks >= 3) {
            setTimeout(() => resolve({ ok: true, method: 'loaders_gone', elapsed: Date.now() - startTime }), 2000);
            return;
          }
        } else {
          consecutiveStableChecks = 0;
        }
      }

      setTimeout(poll, pollInterval);
    }

    // Start polling after initial delay
    setTimeout(poll, 3000);
  });
}


/* ====================================================================
   DETECT FIELDS
   ==================================================================== */
function detectFieldsOnPage() {
  function _deepQueryAll(root, selector) {
    const results = [];
    if (!root) return results;
    results.push(...root.querySelectorAll(selector));
    const walk = (node) => {
      if (node.shadowRoot) {
        results.push(...node.shadowRoot.querySelectorAll(selector));
        for (const child of node.shadowRoot.querySelectorAll('*')) { walk(child); }
      }
      for (const child of node.querySelectorAll('*')) {
        if (child.shadowRoot) walk(child);
      }
    };
    walk(root);
    return results;
  }

  try {
    const inputs = [];
    const buttons = [];

    const inputEls = _deepQueryAll(document,
      'textarea, input[type="text"], input:not([type]), [contenteditable="true"]'
    );
    inputEls.forEach((el, i) => {
      if (el.offsetParent !== null || el.offsetWidth > 0) {
        const rect = el.getBoundingClientRect();
        inputs.push({
          index: i,
          tag: el.tagName.toLowerCase(),
          type: el.type || el.getAttribute('contenteditable') || '',
          id: el.id || '',
          name: el.name || '',
          className: (el.className || '').toString().substring(0, 80),
          placeholder: el.placeholder || el.getAttribute('aria-label') || '',
          selector: buildSelector(el),
          inShadow: el.getRootNode() !== document,
          rect: { top: Math.round(rect.top), left: Math.round(rect.left), width: Math.round(rect.width), height: Math.round(rect.height) }
        });
      }
    });

    const btnEls = _deepQueryAll(document, 'button, [role="button"], input[type="submit"]');
    btnEls.forEach((el, i) => {
      if (el.offsetParent !== null || el.offsetWidth > 0) {
        const rect = el.getBoundingClientRect();
        buttons.push({
          index: i,
          tag: el.tagName.toLowerCase(),
          text: (el.textContent || el.innerText || '').trim().substring(0, 60),
          id: el.id || '',
          className: (el.className || '').toString().substring(0, 80),
          ariaLabel: el.getAttribute('aria-label') || '',
          disabled: el.disabled || false,
          selector: buildSelector(el),
          inShadow: el.getRootNode() !== document,
          rect: { top: Math.round(rect.top), left: Math.round(rect.left), width: Math.round(rect.width), height: Math.round(rect.height) }
        });
      }
    });

    function buildSelector(el) {
      if (el.id) return `#${el.id}`;
      let sel = el.tagName.toLowerCase();
      if (el.name) sel += `[name="${el.name}"]`;
      if (el.type && el.type !== 'text') sel += `[type="${el.type}"]`;
      const ph = el.placeholder || el.getAttribute('aria-label') || '';
      if (ph) sel += `[placeholder="${ph.substring(0, 40)}"]`;
      return sel;
    }

    const hasShadowDOM = document.querySelector('*')?.shadowRoot !== undefined;

    return { ok: true, inputs, buttons, hasShadowDOM, url: window.location.href };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
