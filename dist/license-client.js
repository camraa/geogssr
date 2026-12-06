// license-client.js — v1.0.0
// Runs in the extension's isolated world alongside content.js.
// HWID fingerprint, Google OAuth handshake, free-tier gating, key activation.
// Zero dependencies, MV3-safe (fetch + chrome.storage only).

const LICENSE = (() => {
  const DEFAULT_API = "http://localhost:8787";

  const cfg = {
    apiBase: DEFAULT_API,
    freeGuesses: 3,
    requireLicense: true
  };

  let session = null;
  let status = null;   // { plan, remaining, used, expires, email }
  let lastError = "";

  // ------------------------------------------------------------- HWID -----
  // Stable per-machine fingerprint. Not a security boundary on its own — it is
  // a binding key, so re-farming free guesses means a new fingerprint.
  async function sha256Hex(str) {
    const buf = new TextEncoder().encode(str);
    const digest = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  function canvasSeed() {
    try {
      const c = document.createElement("canvas");
      c.width = 220;
      c.height = 40;
      const ctx = c.getContext("2d");
      if (!ctx) return "noctx";
      ctx.textBaseline = "top";
      ctx.font = "14px 'Arial'";
      ctx.fillStyle = "#f60";
      ctx.fillRect(0, 0, 100, 30);
      ctx.fillStyle = "#069";
      ctx.fillText("Camra_Geogssr/1", 2, 2);
      return c.toDataURL().slice(-96);
    } catch (e) {
      return "canvasfail";
    }
  }

  function webglSeed() {
    try {
      const c = document.createElement("canvas");
      const gl = c.getContext("webgl") || c.getContext("experimental-webgl");
      if (!gl) return "nogl";
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      const vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : "";
      const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : "";
      return vendor + "|" + renderer;
    } catch (e) {
      return "glfail";
    }
  }

  async function computeHwid() {
    const parts = [
      navigator.userAgent,
      navigator.language,
      (navigator.languages || []).join(","),
      String(navigator.hardwareConcurrency || 0),
      String(navigator.deviceMemory || 0),
      String(screen.width) + "x" + String(screen.height),
      String(screen.colorDepth),
      String(window.devicePixelRatio || 1),
      Intl.DateTimeFormat().resolvedOptions().timeZone || "",
      canvasSeed(),
      webglSeed()
    ].join("||");
    return sha256Hex(parts);
  }

  // ---------------------------------------------------------- storage -----
  function storeGet(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
  }

  function storeSet(obj) {
    return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
  }

  // ------------------------------------------------------------- api ------
  async function api(path, body) {
    const res = await fetch(cfg.apiBase + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    });
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    return { ok: res.ok, code: res.status, data: data || {} };
  }

  // ----------------------------------------------------------- init -------
  async function init() {
    const s = await storeGet([
      "ppHwid",
      "ppSession",
      "ppApiBase",
      "ppStatus"
    ]);

    if (s.ppApiBase) cfg.apiBase = s.ppApiBase;
    if (s.ppStatus) status = s.ppStatus;

    if (s.ppHwid) {
      cfg.hwid = s.ppHwid;
    } else {
      cfg.hwid = await computeHwid();
      await storeSet({ ppHwid: cfg.hwid });
    }

    if (s.ppSession) {
      session = s.ppSession;
      await refreshStatus();
    }

    return cfg.hwid;
  }

  function setApiBase(url) {
    cfg.apiBase = String(url || DEFAULT_API).replace(/\/+$/, "");
    storeSet({ ppApiBase: cfg.apiBase });
  }

  // -------------------------------------------------------- oauth ---------
  // Opens the server's Google flow in a tab. The server redirects back to a
  // chrome-extension:// URL carrying ?session=... which we pick up on load.
  function startSignIn() {
    const redirect = chrome.runtime.getURL("license-callback.html");
    const url = cfg.apiBase + "/auth/google/start?redirect=" +
      encodeURIComponent(redirect) + "&hwid=" + encodeURIComponent(cfg.hwid || "");
    chrome.tabs.create({ url: url });
  }

  // Called by license-callback.html with the parsed query params.
  async function completeSignIn(sessionToken, hwid) {
    if (sessionToken) {
      session = sessionToken;
      await storeSet({ ppSession: sessionToken });
    }
    if (hwid && hwid !== cfg.hwid) {
      cfg.hwid = hwid;
      await storeSet({ ppHwid: hwid });
    }
    return refreshStatus();
  }

  async function signOut() {
    session = null;
    status = null;
    lastError = "";
    await storeSet({ ppSession: null, ppStatus: null });
  }

  // ------------------------------------------------------- status ---------
  async function refreshStatus() {
    if (!session) return null;
    const r = await api("/license/status", { session: session, hwid: cfg.hwid });
    if (!r.ok) {
      lastError = (r.data && r.data.error) || "status failed";
      if (r.code === 401) await signOut();
      return null;
    }
    status = r.data;
    await storeSet({ ppStatus: status });
    return status;
  }

  // ------------------------------------------------------- gating ---------
  // Called before every guess. Returns { allowed, reason, remaining }.
  async function consumeGuess() {
    if (!cfg.requireLicense) return { allowed: true, remaining: -1 };

    if (!session) {
      return { allowed: false, reason: "signin", remaining: 0 };
    }

    const r = await api("/license/consume", { session: session, hwid: cfg.hwid });

    if (r.ok && r.data.ok) {
      status = Object.assign({}, status || {}, {
        remaining: r.data.remaining,
        plan: r.data.plan
      });
      await storeSet({ ppStatus: status });
      return { allowed: true, remaining: r.data.remaining, plan: r.data.plan };
    }

    if (r.code === 402) {
      status = Object.assign({}, status || {}, { remaining: 0 });
      await storeSet({ ppStatus: status });
      return { allowed: false, reason: "paywall", remaining: 0 };
    }

    if (r.code === 401) {
      await signOut();
      return { allowed: false, reason: "signin", remaining: 0 };
    }

    lastError = (r.data && r.data.error) || "consume failed";
    return { allowed: false, reason: "error", remaining: 0, detail: lastError };
  }

  // ------------------------------------------------------ activate --------
  async function activateKey(key) {
    if (!session) return { ok: false, error: "sign in first" };
    const r = await api("/license/activate", {
      session: session,
      hwid: cfg.hwid,
      key: String(key || "").trim().toUpperCase()
    });
    if (r.ok && r.data.ok) {
      await refreshStatus();
      return { ok: true, plan: r.data.plan, expires: r.data.expires };
    }
    return { ok: false, error: (r.data && r.data.error) || "activation failed" };
  }

  // -------------------------------------------------------- checkout ------
  async function startCheckout(plan) {
    if (!session) return { ok: false, error: "sign in first" };
    const r = await api("/stripe/checkout", { session: session, plan: plan });
    if (r.ok && r.data.url) {
      chrome.tabs.create({ url: r.data.url });
      return { ok: true };
    }
    return { ok: false, error: (r.data && r.data.error) || "checkout failed" };
  }

  // -------------------------------------------------------- getters -------
  function getState() {
    return {
      hwid: cfg.hwid || "",
      apiBase: cfg.apiBase,
      signedIn: !!session,
      plan: status ? status.plan : "free",
      remaining: status ? status.remaining : 0,
      used: status ? status.used : 0,
      expires: status ? status.expires : 0,
      email: status ? status.email : "",
      error: lastError
    };
  }

  function isPaid() {
    if (!status) return false;
    if (status.plan === "free") return false;
    if (status.expires && status.expires < Date.now()) return false;
    return true;
  }

  return {
    init,
    setApiBase,
    startSignIn,
    completeSignIn,
    signOut,
    refreshStatus,
    consumeGuess,
    activateKey,
    startCheckout,
    getState,
    isPaid,
    computeHwid
  };
})();
