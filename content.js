// content.js - v2.5.0
// Oracle: parses round coords from network responses.
// Placement: MAIN-world map bridge (project + real click), fiber fallback.
// Adds: rebindable hotkeys, permanent panel hiding, auto-play with human motion.

(() => {
  if (window.__ppContent) return;
  window.__ppContent = true;

  const DEFAULT_BINDS = {
    place: "KeyP",
    placeGuess: "KeyG",
    scorePlace: "KeyS",
    dot: "KeyD",
    streamer: "KeyR",
    scoreCycle: "KeyO",
    auto: "KeyA"
  };

  const state = {
    enabled: true,
    decimals: 5,
    targetScore: 5000,
    dotMode: false,
    streamerMode: false,
    maskBottom: true,
    hidePanel: false,
    autoPlay: false,
    binds: Object.assign({}, DEFAULT_BINDS)
  };

  let lat = null;
  let lng = null;
  let placeStatus = "-";
  let discovered = [];

  chrome.storage.sync.get(
    {
      enabled: true,
      decimals: 5,
      targetScore: 5000,
      dotMode: false,
      streamerMode: false,
      maskBottom: true,
      hidePanel: false,
      autoPlay: false,
      binds: DEFAULT_BINDS
    },
    (s) => {
      state.enabled = !!s.enabled;
      state.decimals = Number(s.decimals);
      state.targetScore = Number(s.targetScore);
      state.dotMode = !!s.dotMode;
      state.streamerMode = !!s.streamerMode;
      state.maskBottom = s.maskBottom !== false;
      state.hidePanel = !!s.hidePanel;
      state.autoPlay = !!s.autoPlay;
      state.binds = Object.assign({}, DEFAULT_BINDS, s.binds || {});
      applyStreamerMode();
      renderPanel();
      if (state.autoPlay) autoStart();
    }
  );

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== "pin-precision-update") return;
    if (msg.enabled != null) state.enabled = !!msg.enabled;
    if (msg.decimals != null) state.decimals = Number(msg.decimals);
    if (msg.targetScore != null) state.targetScore = Number(msg.targetScore);
    if (msg.dotMode != null) state.dotMode = !!msg.dotMode;
    if (msg.streamerMode != null) state.streamerMode = !!msg.streamerMode;
    if (msg.maskBottom != null) state.maskBottom = !!msg.maskBottom;
    if (msg.hidePanel != null) state.hidePanel = !!msg.hidePanel;
    if (msg.binds) state.binds = Object.assign({}, DEFAULT_BINDS, msg.binds);
    if (msg.autoPlay != null) {
      state.autoPlay = !!msg.autoPlay;
      if (state.autoPlay) autoStart(); else autoStop();
    }
    applyStreamerMode();
    renderPanel();
  });

  const round = (n, dp) => {
    const f = Math.pow(10, dp);
    return Math.round(n * f) / f;
  };

  // ---------------- Oracle ----------------
  function isCoord(a, b) {
    const x = parseFloat(a), y = parseFloat(b);
    if (isNaN(x) || isNaN(y)) return false;
    if (Math.abs(x) > 90 || Math.abs(y) > 180) return false;
    if (x === 0 && y === 0) return false;
    return true;
  }

  function tryPaths(arr) {
    const paths = [
      (a) => [a[1][0][5][0][1][0][2], a[1][0][5][0][1][0][3]],
      (a) => [a[1][5][0][1][0][2], a[1][5][0][1][0][3]]
    ];
    for (const p of paths) {
      try {
        const r = p(arr);
        if (isCoord(r[0], r[1])) return r;
      } catch (e) {}
    }
    return null;
  }

  function deepFind(obj, depth) {
    if (!obj || typeof obj !== "object" || depth > 9) return null;
    let la = null, ln = null;
    for (const k in obj) {
      const lk = k.toLowerCase();
      if ((lk === "lat" || lk === "latitude") && typeof obj[k] === "number") la = obj[k];
      if ((lk === "lng" || lk === "lon" || lk === "longitude" || lk === "long") && typeof obj[k] === "number") ln = obj[k];
    }
    if (la != null && ln != null && isCoord(la, ln)) return [la, ln];
    for (const k in obj) {
      try {
        const v = obj[k];
        if (v && typeof v === "object") {
          const r = deepFind(v, depth + 1);
          if (r) return r;
        }
      } catch (e) {}
    }
    return null;
  }

  function handlePayload(text) {
    if (!text) return;
    let data;
    try { data = JSON.parse(text); } catch (e) { return; }
    let found = null;
    if (Array.isArray(data)) found = tryPaths(data);
    if (!found) found = deepFind(data, 0);
    if (found && isCoord(found[0], found[1])) {
      lat = parseFloat(found[0]);
      lng = parseFloat(found[1]);
      renderPanel();
    }
  }

  window.addEventListener("message", (e) => {
    if (!e.data || !e.data.__ppSource) return;
    handlePayload(e.data.__ppData);
  });

  // ---------------- Streamer mode + mask ----------------
  let maskEl = null;

  function applyStreamerMode() {
    if (state.streamerMode) {
      window.dispatchEvent(new CustomEvent("pp-gm-dot-clear"));
      window.__ppDotOn = false;
    }
    if (state.streamerMode && state.maskBottom) {
      ensureMask();
    } else {
      removeMask();
    }
    updatePanelVisibility();
  }

  function ensureMask() {
    if (maskEl) { maskEl.style.display = "block"; return; }
    maskEl = document.createElement("div");
    maskEl.id = "pp-mask";
    maskEl.style.cssText = [
      "position:fixed",
      "right:0",
      "bottom:0",
      "width:520px",
      "height:400px",
      "z-index:2147483646",
      "pointer-events:none",
      "background:#0e1013",
      "border-top-left-radius:12px",
      "opacity:0.985"
    ].join(";");
    document.documentElement.appendChild(maskEl);
  }

  function removeMask() {
    if (maskEl && maskEl.parentNode) maskEl.parentNode.removeChild(maskEl);
    maskEl = null;
  }

  function updatePanelVisibility() {
    if (!panel) return;
    const hide = state.streamerMode || state.hidePanel;
    panel.style.display = hide ? "none" : "block";
  }

  // ---------------- Red dot ----------------
  function showDot() {
    if (lat == null || lng == null) return false;
    window.dispatchEvent(new CustomEvent("pp-gm-dot", { detail: { lat: lat, lng: lng } }));
    return true;
  }

  function hideDot() {
    window.dispatchEvent(new CustomEvent("pp-gm-dot-clear"));
  }

  // ---------------- Score target math ----------------
  const WORLD_KM = 14916.862;

  function scoreToRadiusMeters(targetScore) {
    const s = Math.max(1, Math.min(5000, targetScore));
    return (WORLD_KM / 10) * Math.log(5000 / s) * 1000;
  }

  function randomOffsetWithin(latDeg, lngDeg, radiusMeters) {
    const r = radiusMeters * Math.sqrt(Math.random());
    const theta = Math.random() * 2 * Math.PI;
    const dy = r * Math.sin(theta);
    const dx = r * Math.cos(theta);
    return {
      lat: latDeg + dy / 111320,
      lng: lngDeg + dx / (111320 * Math.cos(latDeg * Math.PI / 180))
    };
  }

  // ---------------- Placement ----------------
  const CANDIDATE_NAMES = [
    "onMarkerLocationChanged", "onMapClick", "onLocationChange",
    "onGuessLocationChanged", "onMarkerChange", "onPinChange",
    "setMarker", "setMarkerLocation", "onSelectLocation", "onMapClicked"
  ];

  function tryCall(props, pLat, pLng) {
    for (const name of CANDIDATE_NAMES) {
      if (typeof props[name] === "function") {
        try { props[name]({ lat: pLat, lng: pLng }); return name; } catch (e) {}
      }
    }
    return null;
  }

  function collectFunctionProps(props, set) {
    if (!props) return;
    for (const k in props) {
      try {
        if (typeof props[k] === "function" && /marker|guess|location|pin|click|map/i.test(k)) set.add(k);
      } catch (e) {}
    }
  }

  function scanFiber(fiber, pLat, pLng, depth, names) {
    if (!fiber || depth > 60) return false;
    try {
      const props = fiber.memoizedProps;
      if (props && typeof props === "object") {
        collectFunctionProps(props, names);
        const used = tryCall(props, pLat, pLng);
        if (used) { placeStatus = "ok (" + used + ")"; return true; }
      }
    } catch (e) {}
    let child = null;
    try { child = fiber.child; } catch (e) {}
    while (child) {
      if (scanFiber(child, pLat, pLng, depth + 1, names)) return true;
      try { child = child.sibling; } catch (e) { child = null; }
    }
    return false;
  }

  function findFiberRoots() {
    const roots = [];
    const nodes = document.querySelectorAll("div, canvas, section, main, [class*='guess'], [class*='map']");
    const seen = new Set();
    for (let i = 0; i < nodes.length && i < 6000; i++) {
      const el = nodes[i];
      for (const k of Object.keys(el)) {
        if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$") || k.startsWith("__reactContainer$")) {
          let top = el[k];
          let guard = 0;
          while (top && top.return && guard < 300) { top = top.return; guard++; }
          if (top && !seen.has(top)) { seen.add(top); roots.push(top); }
          break;
        }
      }
    }
    return roots;
  }

  // ---------------- License gate ----------------
  // Every placement is a guess, so every placement costs one unit. The free
  // tier allows a few; past that the server returns 402 and we surface the
  // paywall instead of placing.
  let licState = null;
  let licBusy = false;

  function askBackground(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (resp) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message || "no background" });
            return;
          }
          resolve(resp || { ok: false, error: "empty response" });
        });
      } catch (e) {
        resolve({ ok: false, error: String(e && e.message) });
      }
    });
  }

  async function licenseRefresh() {
    const r = await askBackground({ type: "pp-license-state" });
    if (r && r.ok && r.state) licState = r.state;
    renderPanel();
    return licState;
  }

  async function licenseConsume() {
    const r = await askBackground({ type: "pp-license-consume" });
    if (r && r.allowed) {
      if (licState) {
        licState.remaining = r.remaining;
        if (r.plan) licState.plan = r.plan;
      }
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: (r && r.reason) || "error",
      detail: (r && r.detail) || ""
    };
  }

  function licenseLine() {
    if (!licState) return "license: loading";
    if (!licState.signedIn) return "license: not signed in";
    if (licState.plan && licState.plan !== "free") {
      return "license: " + licState.plan + (licState.email ? " (" + licState.email + ")" : "");
    }
    return "license: free, " + licState.remaining + " left";
  }

  // Async wrapper used by every placement path so the gate cannot be skipped.
  async function licensedPlace(useSafe) {
    if (licBusy) return false;
    licBusy = true;
    try {
      const gate = await licenseConsume();
      if (!gate.allowed) {
        if (gate.reason === "paywall") {
          placeStatus = "paywall: out of free guesses";
        } else if (gate.reason === "signin") {
          placeStatus = "sign in required";
        } else {
          placeStatus = "license error: " + (gate.detail || gate.reason);
        }
        renderPanel();
        return false;
      }
      const ok = placePin(useSafe);
      if (licState && typeof licState.remaining === "number" && licState.remaining > 0) {
        licState.remaining -= 1;
      }
      renderPanel();
      return ok;
    } finally {
      licBusy = false;
    }
  }

  licenseRefresh();
  setInterval(licenseRefresh, 30000);

  function placePin(useSafe) {
    if (lat == null || lng == null) { placeStatus = "no coords"; renderPanel(); return false; }

    let pLat, pLng;

    if (useSafe) {
      const radius = scoreToRadiusMeters(state.targetScore);
      const p = randomOffsetWithin(lat, lng, radius);
      pLat = round(p.lat, state.decimals);
      pLng = round(p.lng, state.decimals);
    } else {
      pLat = round(lat, state.decimals);
      pLng = round(lng, state.decimals);
    }

    try {
      window.dispatchEvent(new CustomEvent("pp-gm-place", { detail: { lat: pLat, lng: pLng } }));
      placeStatus = "ok (gm click)";
      renderPanel();
      return true;
    } catch (e) {}

    const names = new Set();
    const roots = findFiberRoots();
    for (const root of roots) {
      if (scanFiber(root, pLat, pLng, 0, names)) {
        discovered = Array.from(names);
        renderPanel();
        return true;
      }
    }

    discovered = Array.from(names);
    placeStatus = discovered.length ? "no setter (saw: " + discovered.slice(0, 4).join(", ") + ")" : "no react props found";
    renderPanel();
    return false;
  }

  function submitGuess() {
    const btn = document.querySelector('button[data-qa="perform-guess"]');
    if (!btn) { placeStatus = "no guess button"; renderPanel(); return; }
    const delay = Math.floor(Math.random() * 2500) + 600;
    setTimeout(() => {
      const fire = (t) => btn.dispatchEvent(new MouseEvent(t, { view: window, bubbles: true, cancelable: true, buttons: 1 }));
      const d = Math.floor(Math.random() * 100) + 50;
      fire("mousedown");
      setTimeout(() => { fire("mouseup"); fire("click"); }, d);
    }, delay);
  }

  // ---------------- Auto-play ----------------
  const auto = {
    running: false,
    roundKey: null,
    guessedKey: null,
    guessAt: 0,
    nextAt: 0,
    motionTimer: null,
    lastActionAt: 0
  };

  const NEXT_SELECTORS = [
    '[data-qa="next-round-button"]',
    '[data-qa="play-again-button"]',
    '[data-qa="continue-button"]',
    '[data-qa="next-button"]',
    '[data-qa="duel-continue-button"]',
    '[data-qa="play-button"]',
    '[data-qa="start-game-button"]'
  ];

  const NEXT_TEXTS = [
    "rejouer", "play again", "suivant", "next round", "next",
    "continuer", "continue", "jouer", "play", "replay", "partie suivante"
  ];

  function findClickable() {
    for (const sel of NEXT_SELECTORS) {
      const el = document.querySelector(sel);
      if (el && !el.disabled) return el;
    }
    const btns = document.querySelectorAll('button, a[role="button"]');
    for (const b of btns) {
      const t = (b.textContent || "").trim().toLowerCase();
      if (!t || t.length > 30) continue;
      if (NEXT_TEXTS.some((x) => t === x || t.startsWith(x))) return b;
    }
    return null;
  }

  function humanClick(el) {
    if (!el) return false;
    const fire = (type) => el.dispatchEvent(new MouseEvent(type, {
      view: window, bubbles: true, cancelable: true, buttons: 1
    }));
    const d = 60 + Math.random() * 140;
    fire("mouseover");
    setTimeout(() => fire("mousedown"), d);
    setTimeout(() => { fire("mouseup"); fire("click"); }, d + 40 + Math.random() * 90);
    return true;
  }

  // Human camera motion: random pan + zoom in/out, dispatched to the MAIN world
  // which drives the Street View panorama. Timing is jittered so no two rounds
  // look alike in a replay.
  function startMotion() {
    if (!auto.running) return;
    const steps = 4 + Math.floor(Math.random() * 8);
    let i = 0;
    const step = () => {
      if (!auto.running) return;
      window.dispatchEvent(new CustomEvent("pp-human-step", {
        detail: {
          yaw: (Math.random() - 0.5) * 120,
          pitch: (Math.random() - 0.5) * 30,
          zoom: Math.random() < 0.5 ? 0 : 1
        }
      }));
      i++;
      if (i < steps) auto.motionTimer = setTimeout(step, 600 + Math.random() * 1900);
    };
    step();
  }

  function autoStart() {
    if (auto.running) return;
    auto.running = true;
    placeStatus = "auto: running";
    renderPanel();
  }

  function autoStop() {
    auto.running = false;
    if (auto.motionTimer) clearTimeout(auto.motionTimer);
    auto.motionTimer = null;
    placeStatus = "auto: stopped";
    renderPanel();
  }

  function autoTick() {
    if (!auto.running || !state.enabled) return;

    if (lat == null || lng == null) {
      if (Date.now() - auto.lastActionAt > 4000) {
        auto.lastActionAt = Date.now();
        humanClick(findClickable());
      }
      return;
    }

    const key = lat.toFixed(4) + "," + lng.toFixed(4);

    if (key !== auto.roundKey) {
      auto.roundKey = key;
      auto.guessedKey = null;
      auto.guessAt = Date.now() + 5000 + Math.random() * 11000;
      startMotion();
      placeStatus = "auto: round";
      renderPanel();
      return;
    }

    if (auto.guessedKey === key) {
      if (Date.now() > auto.nextAt) {
        auto.nextAt = Date.now() + 2500;
        humanClick(findClickable());
      }
      return;
    }

    if (Date.now() >= auto.guessAt) {
      licensedPlace(true).then((ok) => {
        if (!ok) {
          auto.guessedKey = key;
          auto.nextAt = Date.now() + 8000;
          return;
        }
        setTimeout(submitGuess, 500 + Math.random() * 1400);
        auto.guessedKey = key;
        auto.nextAt = Date.now() + 6000 + Math.random() * 6000;
        placeStatus = "auto: guessed";
        renderPanel();
      });
    }
  }

  setInterval(autoTick, 900);

  // ---------------- Panel ----------------
  let panel = null;

  function keyLabel(code) {
    if (!code) return "-";
    return code.replace(/^Key/, "").replace(/^Digit/, "").replace(/^Numpad/, "num");
  }

  function bindSummary() {
    const b = state.binds;
    return keyLabel(b.place) + " place / " + keyLabel(b.placeGuess) + " guess / " +
      keyLabel(b.scorePlace) + " score / " + keyLabel(b.dot) + " dot / " +
      keyLabel(b.streamer) + " stream / " + keyLabel(b.auto) + " auto";
  }

  function renderPanel() {
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "pp-panel";
      panel.style.cssText = [
        "position:fixed", "bottom:12px", "left:12px", "z-index:2147483647",
        "padding:10px 12px", "background:rgba(20,22,26,0.94)", "color:#e8e8e8",
        "font:11px/1.55 Consolas,monospace", "border-radius:8px", "white-space:pre-wrap",
        "max-width:480px", "border:1px solid rgba(127,209,160,0.4)", "user-select:none"
      ].join(";");
      document.documentElement.appendChild(panel);
    }

    updatePanelVisibility();
    if (state.streamerMode || state.hidePanel) return;

    const lines = [];
    lines.push("Camra_Geogssr v2.5");
    lines.push("status : " + (lat != null ? "coords found" : "waiting for round data"));
    if (lat != null) {
      lines.push("raw    : " + lat.toFixed(6) + ", " + lng.toFixed(6));
      lines.push("snapped: " + round(lat, state.decimals).toFixed(state.decimals) + ", " + round(lng, state.decimals).toFixed(state.decimals) + "  dp=" + state.decimals);
      const rad = scoreToRadiusMeters(state.targetScore);
      lines.push("target : " + state.targetScore + " pts  (~" + Math.round(rad) + " m radius)");
    }
    lines.push("place  : " + placeStatus);
    lines.push(licenseLine());
    if (auto.running) lines.push("auto   : running" + (auto.guessedKey ? " (guessed)" : ""));
    if (discovered.length) lines.push("props  : " + discovered.slice(0, 6).join(", "));
    lines.push("");
    lines.push("binds  : " + bindSummary());
    lines.push("made by 1skf on discord");
    panel.textContent = lines.join("\n");
  }

  // ---------------- Hotkeys (rebindable) ----------------
  function actionForCode(code) {
    const b = state.binds;
    for (const k of Object.keys(b)) {
      if (b[k] === code) return k;
    }
    return null;
  }

  document.addEventListener("keydown", (ev) => {
    if (!state.enabled) return;
    if (ev.target && /input|textarea/i.test(ev.target.tagName)) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

    const action = actionForCode(ev.code);
    if (!action) return;

    if (action === "place") {
      licensedPlace(false);
    } else if (action === "placeGuess") {
      licensedPlace(false).then((ok) => { if (ok) submitGuess(); });
    } else if (action === "scorePlace") {
      licensedPlace(true);
    } else if (action === "dot") {
      if (state.streamerMode) {
        placeStatus = "dot blocked (streamer mode)";
        renderPanel();
      } else if (window.__ppDotOn) {
        hideDot();
        window.__ppDotOn = false;
        placeStatus = "dot off";
        renderPanel();
      } else if (showDot()) {
        window.__ppDotOn = true;
        placeStatus = "red dot shown";
        renderPanel();
      }
    } else if (action === "streamer") {
      state.streamerMode = !state.streamerMode;
      chrome.storage.sync.set({ streamerMode: state.streamerMode });
      applyStreamerMode();
      placeStatus = state.streamerMode ? "streamer ON" : "streamer OFF";
      renderPanel();
    } else if (action === "scoreCycle") {
      const scores = [5000, 4950, 4900, 4850, 4800, 4700, 4500, 4000];
      const i = scores.indexOf(state.targetScore);
      state.targetScore = scores[(i + 1) % scores.length];
      chrome.storage.sync.set({ targetScore: state.targetScore });
      renderPanel();
    } else if (action === "auto") {
      state.autoPlay = !state.autoPlay;
      chrome.storage.sync.set({ autoPlay: state.autoPlay });
      if (state.autoPlay) autoStart(); else autoStop();
    }

    ev.preventDefault();
  }, true);

  renderPanel();
})();
