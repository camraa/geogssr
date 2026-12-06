// background.js — service worker. Owns license session storage so the popup,
// the content script and the OAuth callback tab never race each other.

importScripts("license-client.js");

let ready = null;

function ensureInit() {
  if (!ready) ready = LICENSE.init();
  return ready;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string") return false;

  // --- OAuth callback tab hands us the token ------------------------------
  if (msg.type === "pp-license-session") {
    (async () => {
      try {
        await ensureInit();
        const st = await LICENSE.completeSignIn(msg.session, msg.hwid);
        sendResponse({
          ok: true,
          plan: st ? st.plan : "free",
          remaining: st ? st.remaining : null
        });
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message) });
      }
    })();
    return true;
  }

  // --- State readout for the popup ---------------------------------------
  if (msg.type === "pp-license-state") {
    (async () => {
      try {
        await ensureInit();
        sendResponse({ ok: true, state: LICENSE.getState() });
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message) });
      }
    })();
    return true;
  }

  // --- Actions the popup can trigger -------------------------------------
  if (msg.type === "pp-license-action") {
    (async () => {
      try {
        await ensureInit();
        const a = msg.action;

        if (a === "signin") {
          LICENSE.startSignIn();
          return sendResponse({ ok: true });
        }
        if (a === "signout") {
          await LICENSE.signOut();
          return sendResponse({ ok: true });
        }
        if (a === "refresh") {
          const st = await LICENSE.refreshStatus();
          return sendResponse({ ok: true, state: LICENSE.getState(), status: st });
        }
        if (a === "activate") {
          const r = await LICENSE.activateKey(msg.key);
          return sendResponse(r);
        }
        if (a === "checkout") {
          const r = await LICENSE.startCheckout(msg.plan);
          return sendResponse(r);
        }
        if (a === "setapi") {
          LICENSE.setApiBase(msg.apiBase);
          return sendResponse({ ok: true, state: LICENSE.getState() });
        }

        sendResponse({ ok: false, error: "unknown action" });
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message) });
      }
    })();
    return true;
  }

  // --- Guess gating from the content script ------------------------------
  if (msg.type === "pp-license-consume") {
    (async () => {
      try {
        await ensureInit();
        const r = await LICENSE.consumeGuess();
        sendResponse(r);
      } catch (e) {
        sendResponse({ allowed: false, reason: "error", detail: String(e && e.message) });
      }
    })();
    return true;
  }

  return false;
});

chrome.runtime.onInstalled.addListener(() => {
  ensureInit();
});
