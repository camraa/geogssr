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

render();
