const ACCURACY = {
  0: "~111 km",
  1: "~11 km",
  2: "~1.1 km",
  3: "~110 m",
  4: "~11 m",
  5: "~1.1 m",
  6: "~11 cm"
};

const WORLD_KM = 14916.862;

const DEFAULT_BINDS = {
  place: "KeyP",
  placeGuess: "KeyG",
  scorePlace: "KeyS",
  dot: "KeyD",
  streamer: "KeyR",
  scoreCycle: "KeyO",
  auto: "KeyA"
};

const BIND_LABELS = {
  place: "Place exact",
  placeGuess: "Place + guess",
  scorePlace: "Score-target place",
  dot: "Red dot toggle",
  streamer: "Streamer mode",
  scoreCycle: "Cycle score",
  auto: "Auto-play toggle"
};

function scoreToRadiusMeters(score) {
  const s = Math.max(1, Math.min(5000, score));
  return (WORLD_KM / 10) * Math.log(5000 / s) * 1000;
}

function keyLabel(code) {
  if (!code) return "-";
  return code.replace(/^Key/, "").replace(/^Digit/, "").replace(/^Numpad/, "num");
}

const enabledEl = document.getElementById("enabled");
const dpEl = document.getElementById("dp");
const dpVal = document.getElementById("dpVal");
const accHint = document.getElementById("accHint");
const scoreVal = document.getElementById("scoreVal");
const radHint = document.getElementById("radHint");
const dotModeEl = document.getElementById("dotMode");
const tiers = document.getElementById("tiers");
const streamerEl = document.getElementById("streamerMode");
const maskBottomEl = document.getElementById("maskBottom");
const streamerOpts = document.getElementById("streamerOpts");
const hidePanelEl = document.getElementById("hidePanel");
const autoPlayEl = document.getElementById("autoPlay");
const bindsEl = document.getElementById("binds");
const resetBindsEl = document.getElementById("resetBinds");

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

let listeningFor = null;

function render() {
  const dp = Number(dpEl.value);
  dpVal.textContent = dp;
  accHint.textContent = (ACCURACY[dp] || "-") + " accuracy";

  scoreVal.textContent = state.targetScore;
  radHint.textContent = "radius ~" + Math.round(scoreToRadiusMeters(state.targetScore)) + " m around the answer";

  for (const btn of tiers.querySelectorAll("button")) {
    btn.classList.toggle("on", Number(btn.dataset.score) === state.targetScore);
  }

  streamerOpts.classList.toggle("off", !state.streamerMode);
  renderBinds();
}

function renderBinds() {
  bindsEl.textContent = "";
  for (const key of Object.keys(BIND_LABELS)) {
    const label = document.createElement("span");
    label.textContent = BIND_LABELS[key];
    bindsEl.appendChild(label);

    const btn = document.createElement("button");
    btn.className = "bindbtn";
    btn.dataset.action = key;
    btn.textContent = listeningFor === key ? "press..." : keyLabel(state.binds[key]);
    if (listeningFor === key) btn.classList.add("listening");
    btn.addEventListener("click", () => {
      listeningFor = listeningFor === key ? null : key;
      renderBinds();
    });
    bindsEl.appendChild(btn);
  }
}

window.addEventListener("keydown", (e) => {
  if (!listeningFor) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.code === "Escape") {
    listeningFor = null;
    renderBinds();
    return;
  }
  if (/^(Control|Shift|Alt|Meta)/.test(e.code)) return;

  // Clear any other action already using this key.
  for (const k of Object.keys(state.binds)) {
    if (state.binds[k] === e.code && k !== listeningFor) {
      state.binds[k] = "";
    }
  }
  state.binds[listeningFor] = e.code;
  listeningFor = null;
  save();
  notify();
  renderBinds();
}, true);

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

    enabledEl.checked = state.enabled;
    dpEl.value = state.decimals;
    dotModeEl.checked = state.dotMode;
    streamerEl.checked = state.streamerMode;
    maskBottomEl.checked = state.maskBottom;
    hidePanelEl.checked = state.hidePanel;
    autoPlayEl.checked = state.autoPlay;
    render();
  }
);

function save() {
  chrome.storage.sync.set({
    enabled: state.enabled,
    decimals: state.decimals,
    targetScore: state.targetScore,
    dotMode: state.dotMode,
    streamerMode: state.streamerMode,
    maskBottom: state.maskBottom,
    hidePanel: state.hidePanel,
    autoPlay: state.autoPlay,
    binds: state.binds
  });
}

function notify() {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (!tab || !tab.id) return;
    chrome.tabs.sendMessage(tab.id, {
      type: "pin-precision-update",
      enabled: state.enabled,
      decimals: state.decimals,
      targetScore: state.targetScore,
      dotMode: state.dotMode,
      streamerMode: state.streamerMode,
      maskBottom: state.maskBottom,
      hidePanel: state.hidePanel,
      autoPlay: state.autoPlay,
      binds: state.binds
    }).catch(() => {});
  });
}

enabledEl.addEventListener("change", () => {
  state.enabled = enabledEl.checked;
  save(); notify();
});

dpEl.addEventListener("input", () => {
  state.decimals = Number(dpEl.value);
  render(); save(); notify();
});

dotModeEl.addEventListener("change", () => {
  state.dotMode = dotModeEl.checked;
  save(); notify();
});

streamerEl.addEventListener("change", () => {
  state.streamerMode = streamerEl.checked;
  render(); save(); notify();
});

maskBottomEl.addEventListener("change", () => {
  state.maskBottom = maskBottomEl.checked;
  save(); notify();
});

hidePanelEl.addEventListener("change", () => {
  state.hidePanel = hidePanelEl.checked;
  save(); notify();
});

autoPlayEl.addEventListener("change", () => {
  state.autoPlay = autoPlayEl.checked;
  save(); notify();
});

tiers.addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  state.targetScore = Number(btn.dataset.score);
  render(); save(); notify();
});

resetBindsEl.addEventListener("click", () => {
  state.binds = Object.assign({}, DEFAULT_BINDS);
  listeningFor = null;
  save(); notify();
  renderBinds();
});

// ---------------- License UI ----------------
const licStatusEl = document.getElementById("licStatus");
const licDetailEl = document.getElementById("licDetail");
const licMsgEl = document.getElementById("licMsg");
const licSignedOut = document.getElementById("licSignedOut");
const licSignedIn = document.getElementById("licSignedIn");
const licSignInBtn = document.getElementById("licSignIn");
const licSignOutBtn = document.getElementById("licSignOut");
const licActivateBtn = document.getElementById("licActivate");
const licRefreshBtn = document.getElementById("licRefresh");
const licKeyEl = document.getElementById("licKey");

function bg(msg) {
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

function renderLicense(st) {
  if (!st) {
    licStatusEl.textContent = "unavailable";
    return;
  }
  licSignedOut.style.display = st.signedIn ? "none" : "block";
  licSignedIn.style.display = st.signedIn ? "block" : "none";

  if (!st.signedIn) {
    licStatusEl.textContent = "signed out";
    licDetailEl.textContent = "Sign in to get your free guesses, then a key for more.";
    return;
  }

  if (st.plan && st.plan !== "free") {
    licStatusEl.textContent = st.plan;
    const exp = st.expires ? new Date(st.expires).toLocaleDateString() : "never";
    licDetailEl.textContent = "expires " + exp + (st.email ? " · " + st.email : "");
  } else {
    licStatusEl.textContent = st.remaining + " free left";
    licDetailEl.textContent = (st.email || "signed in") + " · used " + st.used;
  }
}

async function loadLicense() {
  const r = await bg({ type: "pp-license-state" });
  if (r && r.ok) renderLicense(r.state);
  else licStatusEl.textContent = "error";
}

licSignInBtn.addEventListener("click", async () => {
  const r = await bg({ type: "pp-license-action", action: "signin" });
  if (!r.ok) licMsgEl.textContent = r.error || "sign-in failed";
  else licMsgEl.textContent = "Complete the Google sign-in in the new tab.";
});

licSignOutBtn.addEventListener("click", async () => {
  await bg({ type: "pp-license-action", action: "signout" });
  licMsgEl.textContent = "Signed out.";
  loadLicense();
});

licRefreshBtn.addEventListener("click", async () => {
  const r = await bg({ type: "pp-license-action", action: "refresh" });
  if (r && r.ok) {
    renderLicense(r.state);
    licMsgEl.textContent = "Refreshed.";
  } else {
    licMsgEl.textContent = (r && r.error) || "refresh failed";
  }
});

licActivateBtn.addEventListener("click", async () => {
  const key = (licKeyEl.value || "").trim();
  if (!key) { licMsgEl.textContent = "Enter a key first."; return; }
  const r = await bg({ type: "pp-license-action", action: "activate", key: key });
  if (r && r.ok) {
    licMsgEl.textContent = "Activated: " + r.plan;
    licKeyEl.value = "";
    loadLicense();
  } else {
    licMsgEl.textContent = (r && r.error) || "activation failed";
  }
});

for (const btn of document.querySelectorAll("[data-plan]")) {
  btn.addEventListener("click", async () => {
    const r = await bg({ type: "pp-license-action", action: "checkout", plan: btn.dataset.plan });
    if (r && r.ok) licMsgEl.textContent = "Checkout opened in a new tab.";
    else licMsgEl.textContent = (r && r.error) || "checkout failed";
  });
}

loadLicense();

render();
