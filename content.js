/* ============================================================
   AutoGrok — Content Script
   ============================================================
   Runs on every page. Acts as a bridge for messages from the
   popup / background when needed. Lightweight — no DOM changes.
   ============================================================ */

// Listen for messages from popup or background
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === 'PING') {
    sendResponse({ ok: true, url: window.location.href, title: document.title });
    return true;
  }

  if (msg.action === 'GET_PAGE_INFO') {
    sendResponse({
      ok: true,
      url: window.location.href,
      title: document.title,
      readyState: document.readyState
    });
    return true;
  }
});

// Signal that content script is loaded
console.log('[AutoGrok] Content script loaded on:', window.location.href);
