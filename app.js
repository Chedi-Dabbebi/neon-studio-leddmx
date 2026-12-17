import {
  LedTransport,
  powerFrame,
  brightnessFrame,
  colorFrame,
  speedFrame,
  effectFrame,
  musicModeFrame,
  sensitivityFrame,
  clamp
} from "./protocol.js";
import { evaluatePattern, hexToRgb, rgbToCss } from "./patterns.js";

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const PATTERN_FRAME_INTERVAL_MS = 45;

const state = {
  demo: new URLSearchParams(location.search).get("demo") !== "0",
  powered: true,
  brightness: 75,
  speed: 50,
  color: "#78dce8",
  colorOrder: localStorage.getItem("neon.colorOrder") || "RGB",
  acknowledge: localStorage.getItem("neon.ack") === "true",
  scanAllDevices: false,
  activeEffect: null,
  activePattern: null,
  patternRunning: false,
  patternWritePending: false,
  lastSendAt: 0,
  transport: null,
  effects: [],
  mic: null,
  musicRunning: false,
  sensitivity: 55
};

const defaultScenes = [
  { id: "ocean", name: "Ocean drift", type: "gradient", palette: ["#087d9b", "#00b7a5", "#5be9c2"], speed: 35, intensity: 100, glyph: "≋" },
  { id: "sunset", name: "Sunset glow", type: "breathe", palette: ["#ff785a", "#ff4f8a", "#a45bd2"], speed: 30, intensity: 100, glyph: "◒" },
  { id: "party", name: "Neon party", type: "chase", palette: ["#ff3b81", "#8b5cf6", "#20c5ff", "#ffcf70"], speed: 62, intensity: 100, glyph: "✦" },
  { id: "candle", name: "Soft candle", type: "candle", palette: ["#ff9b54", "#ffd166"], speed: 25, intensity: 100, glyph: "♨" },
  { id: "aurora", name: "Aurora haze", type: "aurora", palette: ["#18b8cc", "#36dfa1", "#a779ff"], speed: 32, intensity: 100, glyph: "✧" },
  { id: "glacier", name: "Glacier flow", type: "gradient", palette: ["#287bd1", "#31c5ed", "#d6f7ff"], speed: 28, intensity: 100, glyph: "❄" },
  { id: "ember", name: "Ember glow", type: "ember", palette: ["#ed3c2d", "#ff7b32", "#ffd166"], speed: 38, intensity: 100, glyph: "🔥" },
  { id: "rose", name: "Rose cloud", type: "breathe", palette: ["#e657aa", "#ff82a8", "#ffd0c2"], speed: 26, intensity: 100, glyph: "✿" }
];

const previousStockScenes = [
  { id: "ocean", type: "gradient", palette: ["#172b56", "#176b87", "#55d6be"], speed: 42, intensity: 100 },
  { id: "ocean", type: "gradient", palette: ["#063b55", "#087e8b", "#55d6be"], speed: 35, intensity: 88 },
  { id: "sunset", type: "breathe", palette: ["#ff7b54", "#d94b86"], speed: 35, intensity: 92 },
  { id: "sunset", type: "breathe", palette: ["#ff694f", "#e84a7f", "#8f4ca8"], speed: 30, intensity: 86 },
  { id: "party", type: "chase", palette: ["#ff3b81", "#8b5cf6", "#20c5ff", "#ffcf70"], speed: 72, intensity: 100 },
  { id: "party", type: "chase", palette: ["#ff3b81", "#8b5cf6", "#20c5ff", "#ffcf70"], speed: 62, intensity: 100 },
  { id: "candle", type: "candle", palette: ["#ff9b54", "#ffd166"], speed: 25, intensity: 78 },
  { id: "aurora", type: "aurora", palette: ["#164e83", "#26c6ad", "#a77bff"], speed: 32, intensity: 90 },
  { id: "glacier", type: "gradient", palette: ["#123a70", "#50b4d8", "#d3f4ff"], speed: 28, intensity: 90 },
  { id: "ember", type: "ember", palette: ["#7d1825", "#e74e2b", "#ffb347"], speed: 38, intensity: 88 },
  { id: "rose", type: "breathe", palette: ["#702d70", "#df5f9d", "#ffb3a7"], speed: 26, intensity: 84 }
];

function loadScenes() {
  try {
    const saved = JSON.parse(localStorage.getItem("neon.scenes"));
    if (!Array.isArray(saved)) return defaultScenes;
    const defaultNames = new Set(defaultScenes.map(scene => scene.name));
    const defaults = defaultScenes.map(scene => {
      const savedScene = saved.find(item => item.id === scene.id || item.name === scene.name);
      if (!savedScene) return scene;
      const unchangedStock = previousStockScenes.some(previous =>
        previous.id === scene.id &&
        previous.type === savedScene.type &&
        previous.speed === savedScene.speed &&
        previous.intensity === savedScene.intensity &&
        previous.palette.join() === savedScene.palette?.join()
      );
      return unchangedStock ? scene : { ...scene, ...savedScene };
    });
    return [...defaults, ...saved.filter(item => !defaultNames.has(item.name) &&
      !defaultScenes.some(scene => scene.id === item.id))];
  } catch {
    return defaultScenes;
  }
}

let scenes = loadScenes();

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function setRangeFill(input) {
  const pct = ((input.value - input.min) / (input.max - input.min)) * 100;
  input.style.setProperty("--range", `${pct}%`);
}

function hexToRgbString(hex) {
  const rgb = hexToRgb(hex);
  return `${rgb.r}, ${rgb.g}, ${rgb.b}`;
}

function cssForPattern(scene) {
  const colors = scene.palette?.length ? scene.palette : ["#8b5cf6"];
  return `linear-gradient(135deg, ${colors.join(", ")})`;
}

function setConnectionStatus(name, detail, kind = "demo") {
  const connection = $("#connection");
  connection.className = `connection ${kind}`;
  $("#connectionName").textContent = name;
  $("#connectionDetail").textContent = detail;
  $("#settingsStatus").textContent = kind === "connected" ? "Connected" : kind === "demo" ? "Demo mode" : "Disconnected";
}

state.transport = new LedTransport(detail => {
  if (detail.startsWith("Connected")) setConnectionStatus(detail.replace("Connected: ", ""), "LEDDMX-03 ready", "connected");
  else if (detail === "Disconnected") setConnectionStatus("Not connected", "Tap to connect", "disconnected");
  else {
    setConnectionStatus(detail, "Bluetooth connection in progress", "connecting");
    $("#settingsStatus").textContent = detail;
  }
});

async function writeFrame(frame, acknowledge = state.acknowledge) {
  if (state.demo) return;
  await state.transport.write(frame, acknowledge);
}

function sendColor(rgb, acknowledge = false) {
  const scale = state.brightness / 100;
  const scaled = {
    r: Math.round(rgb.r * scale),
    g: Math.round(rgb.g * scale),
    b: Math.round(rgb.b * scale)
  };
  return writeFrame(colorFrame(scaled, state.colorOrder), acknowledge)
    .catch(error => showToast(error.message));
}

async function connectController() {
  state.demo = false;
  try {
    await state.transport.connect(state.scanAllDevices);
    state.scanAllDevices = false;
  } catch (error) {
    state.demo = true;
    state.transport.disconnect();
    const errorText = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    if (!state.scanAllDevices && !state.transport.selectionCompleted && error instanceof Error && error.name === "NotFoundError") {
      state.scanAllDevices = true;
      setConnectionStatus("No LEDDMX found", "Click again to scan all devices", "error");
      $("#settingsStatus").textContent = `${errorText} — click Connect again to scan all nearby Bluetooth devices.`;
      showToast(errorText);
      return;
    }
    state.scanAllDevices = false;
    setConnectionStatus("Connection failed", errorText, "error");
    $("#settingsStatus").textContent = errorText;
    showToast(errorText);
  }
}

function disconnectController() {
  state.transport.disconnect();
  state.demo = true;
  setConnectionStatus("Demo controller", "Preview mode", "demo");
  showToast("Switched to demo mode");
}

async function setPower(on) {
  state.powered = on;
  $("#powerButton").classList.toggle("on", on);
  if (!on) stopPattern();
  try {
    await writeFrame(powerFrame(on), true);
  } catch (error) {
    showToast(error.message);
  }
}

async function setBrightness(value) {
  state.brightness = Number(value);
  $("#brightnessOutput").textContent = `${state.brightness}%`;
  setRangeFill($("#brightnessSlider"));
  clearTimeout(setBrightness.timer);
  setBrightness.timer = setTimeout(async () => {
    try {
      if (state.activeEffect !== null) {
        await writeFrame(brightnessFrame(state.brightness));
      } else if (state.activePattern) {
        await sendColor(evaluatePattern(state.activePattern, performance.now() / 1000));
      } else {
        await sendColor(hexToRgb(state.color), true);
      }
    } catch (error) {
      showToast(error.message);
    }
  }, 70);
}

async function setSpeed(value) {
  state.speed = Number(value);
  $("#speedOutput").textContent = `${state.speed}%`;
  setRangeFill($("#speedSlider"));
  clearTimeout(setSpeed.timer);
  setSpeed.timer = setTimeout(async () => {
    try {
      await writeFrame(speedFrame(state.speed));
    } catch (error) {
      showToast(error.message);
    }
  }, 80);
}

function navigate(page) {
  $$(".page").forEach(el => el.classList.remove("active"));
  $$(".nav-item").forEach(el => el.classList.remove("active"));
  const map = {
    home: ["homePage", "Control"],
    effects: ["effectsPage", "Built-in effects"],
    patterns: ["patternsPage", "Scenes"],
    music: ["musicPage", "Music"],
    settings: ["settingsPage", "Settings"]
  };
  const [pageId, title] = map[page];
  $(`#${pageId}`).classList.add("active");
  $(`[data-nav="${page}"]`).classList.add("active");
  $("#pageTitle").textContent = title;
  history.replaceState(null, "", `#${page}`);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function familyForEffect(name) {
  if (/Dreaming/i.test(name)) return "Dreaming";
  if (/Trailing/i.test(name)) return "Trailing";
  if (/Streaming/i.test(name)) return "Streaming";
  if (/Curtain/i.test(name)) return "Curtain";
  if (/Follow/i.test(name)) return "Curtain";
  if (/Flutter/i.test(name)) return "Flutter";
  if (/Hop|Strobe White/i.test(name)) return "Hop";
  if (/Horse Race/i.test(name)) return "Horse Race";
  if (/Run/i.test(name)) return "Run";
  if (/Flow/i.test(name)) return "Flow";
  if (/Swab/i.test(name)) return "Swab";
  return "Other";
}

function effectCard(effect, compact = false) {
  const button = document.createElement("button");
  button.className = `effect-card${compact ? " compact-card" : ""}`;
  button.dataset.effect = String(effect.n);
  button.innerHTML = `<i></i><small>#${effect.n}</small><strong>${effect.name}</strong>`;
  return button;
}

async function sendEffect(effect) {
  state.activeEffect = effect.n;
  state.activePattern = null;
  stopPattern();
  $$(".effect-card").forEach(card => card.classList.toggle("active", Number(card.dataset.effect) === effect.n));
  $("#activePatternName").textContent = effect.name;
  let mode = effect.n;
  if (mode >= 81 && mode <= 94 && mode % 2 === 1) mode += 1;
  try {
    await writeFrame(brightnessFrame(state.brightness));
    await writeFrame(effectFrame(mode), true);
  } catch (error) {
    showToast(error.message);
  }
}

function patternLabel(type) {
  return ({
    gradient: "Smooth blend",
    chase: "Color cycle",
    breathe: "Breathing color",
    pulse: "Pulse",
    rainbow: "Rainbow",
    comet: "Glow pulse",
    strobe: "Strobe",
    sparkle: "Sparkle",
    candle: "Candle",
    aurora: "Aurora drift",
    ember: "Ember flicker"
  })[type] || type;
}

function renderEffects() {
  const search = $("#effectSearch").value.trim().toLowerCase();
  const family = $("#familyFilter").value;
  const usable = state.effects.filter(effect => effect.n >= 1 && effect.n <= 210);
  const filtered = usable.filter(effect => {
    const matchesSearch = !search || effect.name.toLowerCase().includes(search) || String(effect.n).includes(search);
    const matchesFamily = family === "all" || familyForEffect(effect.name) === family;
    return matchesSearch && matchesFamily;
  });
  const grid = $("#effectsGrid");
  grid.replaceChildren(...filtered.map(effect => effectCard(effect)));
}

function renderPopularEffects() {
  const popularIds = [1, 23, 39, 57, 77, 81, 95, 123, 153, 203];
  const usable = popularIds.map(id => state.effects.find(effect => effect.n === id)).filter(Boolean);
  $("#popularEffects").replaceChildren(...usable.slice(0, 5).map(effect => effectCard(effect, true)));
}

function renderScenes() {
  const quick = $("#quickScenes");
  quick.replaceChildren(...scenes.slice(0, 4).map(scene => {
    const button = document.createElement("button");
    button.className = "scene-card";
    button.style.setProperty("--scene-glow", cssForPattern(scene));
    button.innerHTML = `<span class="scene-glyph">${scene.glyph || "✦"}</span><strong>${scene.name}</strong><small>${patternLabel(scene.type)}</small>`;
    button.addEventListener("click", () => startPattern(scene));
    return button;
  }));

  const library = $("#sceneLibrary");
  library.replaceChildren(...scenes.map(scene => {
    const item = document.createElement("div");
    item.className = "scene-list-item";
    item.style.setProperty("--scene-glow", cssForPattern(scene));
    item.innerHTML = `<i></i><span><strong>${scene.name}</strong><small>${patternLabel(scene.type)} · ${scene.speed}% speed</small></span><button title="Run scene">▶</button>`;
    item.querySelector("button").addEventListener("click", () => {
      loadSceneEditor(scene);
      startPattern(scene);
    });
    item.addEventListener("dblclick", () => loadSceneEditor(scene));
    return item;
  }));
}

function loadSceneEditor(scene) {
  $("#sceneEditorTitle").textContent = scene.name;
  $("#sceneName").value = scene.name;
  $("#patternType").value = scene.type;
  $("#patternSpeed").value = scene.speed;
  $("#patternSpeedOutput").textContent = `${scene.speed}%`;
  $("#patternIntensity").value = scene.intensity;
  $("#patternIntensityOutput").textContent = `${scene.intensity}%`;
  renderPaletteEditor(scene.palette);
  setRangeFill($("#patternSpeed"));
  setRangeFill($("#patternIntensity"));
}

function currentEditorScene() {
  return {
    id: `scene-${Date.now()}`,
    name: $("#sceneName").value.trim() || "Untitled scene",
    type: $("#patternType").value,
    palette: $$("#paletteEditor input").map(input => input.value),
    speed: Number($("#patternSpeed").value),
    intensity: Number($("#patternIntensity").value),
    glyph: "✦"
  };
}

function renderPaletteEditor(palette) {
  const values = [...palette];
  while (values.length < 5) values.push(values[values.length - 1] || "#78dce8");
  $("#paletteEditor").replaceChildren(...values.slice(0, 5).map(value => {
    const input = document.createElement("input");
    input.type = "color";
    input.value = value;
    return input;
  }));
}

function saveScene() {
  const scene = currentEditorScene();
  const oldIndex = scenes.findIndex(item => item.name === scene.name);
  if (oldIndex >= 0) scenes[oldIndex] = { ...scenes[oldIndex], ...scene };
  else scenes.push(scene);
  localStorage.setItem("neon.scenes", JSON.stringify(scenes));
  renderScenes();
  showToast("Scene saved");
}

function stopPattern() {
  state.patternRunning = false;
  $("#runSceneButton").innerHTML = "<span>▶</span> Run scene";
}

function startPattern(scene) {
  state.activePattern = scene;
  state.activeEffect = null;
  state.patternRunning = true;
  if (!state.powered) void setPower(true);
  $("#activePatternName").textContent = scene.name;
  $("#runSceneButton").innerHTML = "<span>■</span> Stop scene";
  loadSceneEditor(scene);
  showToast(`${scene.name} running`);
}

function setFixedColor(hex) {
  state.color = hex;
  $("#colorPicker").value = hex;
  $("#colorPreview").style.background = hex;
  stopPattern();
  state.activeEffect = null;
  state.activePattern = null;
  $$(".effect-card").forEach(card => card.classList.remove("active"));
  $("#activePatternName").textContent = "Fixed color";
  sendColor(hexToRgb(hex), true);
}

function renderStrip(time) {
  const canvas = $("#stripCanvas");
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (canvas.width !== Math.round(rect.width * dpr)) {
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = rect.width;
  const h = rect.height;
  ctx.clearRect(0, 0, w, h);

  let css;
  if (state.activePattern && state.patternRunning) {
    const rgb = evaluatePattern(state.activePattern, time / 1000);
    css = rgbToCss(rgb);
  } else if (state.activeEffect !== null) {
    const hue = (time / 28 + state.activeEffect * 3) % 360;
    css = `hsl(${hue} 75% 65%)`;
  } else {
    css = state.color;
  }

  ctx.save();
  ctx.translate(w * .02, h * .5);
  const stripW = w * .96;
  const stripH = 66;
  ctx.shadowColor = css;
  ctx.shadowBlur = state.powered ? 36 : 0;
  ctx.fillStyle = state.powered ? css : "#171923";
  ctx.beginPath();
  ctx.roundRect(0, -stripH / 2, stripW, stripH, stripH / 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.globalAlpha = .42;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.roundRect(10, -stripH / 2 + 9, stripW - 20, 8, 4);
  ctx.fill();
  ctx.restore();

  requestAnimationFrame(renderStrip);
}

function sendPatternLoop() {
  const now = performance.now();
  if (state.patternRunning && state.activePattern) {
    if (!state.patternWritePending && now - state.lastSendAt >= PATTERN_FRAME_INTERVAL_MS) {
      const patternRgb = evaluatePattern(state.activePattern, now / 1000);
      state.patternWritePending = true;
      sendColor(patternRgb).finally(() => { state.patternWritePending = false; });
      state.lastSendAt = now;
    }
  }
  setTimeout(sendPatternLoop, PATTERN_FRAME_INTERVAL_MS);
}

async function initMicrophone() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast("Microphone access is unavailable in this browser");
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = .72;
    source.connect(analyser);
    state.mic = { context, analyser, stream };
    state.musicRunning = true;
    $("#musicStatus").textContent = "Listening";
    $("#musicBadge").textContent = "LIVE";
    $("#musicBadge").classList.add("live");
    $("#musicButton").innerHTML = "<span>■</span> Stop microphone";
    await writeFrame(musicModeFrame(Number($("#musicMode").value), state.sensitivity), true);
    await writeFrame(sensitivityFrame(state.sensitivity));
    drawMusic();
  } catch (error) {
    showToast(error.message || "Microphone permission denied");
  }
}

function stopMicrophone() {
  state.musicRunning = false;
  state.mic?.stream?.getTracks().forEach(track => track.stop());
  state.mic?.context?.close();
  state.mic = null;
  $("#musicStatus").textContent = "Microphone off";
  $("#musicBadge").textContent = "STOPPED";
  $("#musicBadge").classList.remove("live");
  $("#musicButton").innerHTML = "<span>●</span> Start microphone";
  $$(".band i").forEach(bar => bar.style.width = "10%");
}

function drawMusic() {
  if (!state.musicRunning || !state.mic) return;
  const canvas = $("#musicCanvas");
  const ctx = canvas.getContext("2d");
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== rect.width * dpr) {
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = rect.width;
  const h = rect.height;
  const data = new Uint8Array(state.mic.analyser.frequencyBinCount);
  state.mic.analyser.getByteFrequencyData(data);
  ctx.clearRect(0, 0, w, h);

  const bars = 44;
  const gap = 5;
  const barW = (w - gap * (bars - 1)) / bars;
  let bass = 0, mid = 0, treble = 0;
  for (let i = 0; i < bars; i++) {
    const value = data[Math.floor(i * data.length / bars)] / 255;
    const barH = 12 + value * (h - 24);
    const gradient = ctx.createLinearGradient(0, h, 0, h - barH);
    gradient.addColorStop(0, "#6a58df");
    gradient.addColorStop(.55, "#7ddcf4");
    gradient.addColorStop(1, "#db83ff");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.roundRect(i * (barW + gap), h - barH, barW, barH, barW / 2);
    ctx.fill();
    if (i < 8) bass += value;
    else if (i < 24) mid += value;
    else treble += value;
  }
  bass /= 8;
  mid /= 16;
  treble /= 20;
  $("[data-band=bass] i").style.width = `${clamp(bass * 100, 5, 100)}%`;
  $("[data-band=mid] i").style.width = `${clamp(mid * 100, 5, 100)}%`;
  $("[data-band=treble] i").style.width = `${clamp(treble * 100, 5, 100)}%`;

  const band = bass > mid && bass > treble ? "#ff496c" : treble > mid ? "#66d9ef" : "#9d86ff";
  const now = performance.now();
  if (now - state.lastSendAt > 160) {
    sendColor(hexToRgb(band));
    state.lastSendAt = now;
  }
  requestAnimationFrame(drawMusic);
}

function bindEvents() {
  $$("[data-nav]").forEach(button => button.addEventListener("click", () => navigate(button.dataset.nav)));
  $("#connectButton").addEventListener("click", connectController);
  $("#settingsConnect").addEventListener("click", connectController);
  $("#disconnectButton").addEventListener("click", disconnectController);
  $("#powerButton").addEventListener("click", () => setPower(!state.powered));
  $("#brightnessSlider").addEventListener("input", event => setBrightness(event.target.value));
  $("#speedSlider").addEventListener("input", event => setSpeed(event.target.value));
  $("#colorPicker").addEventListener("input", event => setFixedColor(event.target.value));
  $("#randomColor").addEventListener("click", () => {
    const h = Math.floor(Math.random() * 360);
    const rgb = hslToHex(h, 82, 62);
    setFixedColor(rgb);
  });
  $("#effectSearch").addEventListener("input", renderEffects);
  $("#familyFilter").addEventListener("change", renderEffects);
  $("#effectsGrid").addEventListener("click", event => {
    const card = event.target.closest("[data-effect]");
    if (!card) return;
    const effect = state.effects.find(item => item.n === Number(card.dataset.effect));
    if (effect) sendEffect(effect);
  });
  $("#popularEffects").addEventListener("click", event => {
    const card = event.target.closest("[data-effect]");
    if (!card) return;
    const effect = state.effects.find(item => item.n === Number(card.dataset.effect));
    if (effect) sendEffect(effect);
  });
  $("#saveScene").addEventListener("click", saveScene);
  $("#runSceneButton").addEventListener("click", () => {
    if (state.patternRunning) stopPattern();
    else startPattern(currentEditorScene());
  });
  $("#patternSpeed").addEventListener("input", event => {
    $("#patternSpeedOutput").textContent = `${event.target.value}%`;
    setRangeFill(event.target);
  });
  $("#patternIntensity").addEventListener("input", event => {
    $("#patternIntensityOutput").textContent = `${event.target.value}%`;
    setRangeFill(event.target);
  });
  $("#patternType").addEventListener("change", () => {
    $("#sceneEditorTitle").textContent = $("#sceneName").value || "Custom scene";
  });
  $("#sceneName").addEventListener("input", event => {
    $("#sceneEditorTitle").textContent = event.target.value || "Untitled scene";
  });
  $("#colorOrder").value = state.colorOrder;
  $("#colorOrder").addEventListener("change", event => {
    state.colorOrder = event.target.value;
    localStorage.setItem("neon.colorOrder", state.colorOrder);
    showToast(`Channel order set to ${state.colorOrder}`);
  });
  $("#ackToggle").checked = state.acknowledge;
  $("#ackToggle").addEventListener("change", event => {
    state.acknowledge = event.target.checked;
    localStorage.setItem("neon.ack", String(state.acknowledge));
  });
  $$("[data-test-color]").forEach(button => button.addEventListener("click", () => setFixedColor(button.dataset.testColor)));
  $("#musicButton").addEventListener("click", () => state.musicRunning ? stopMicrophone() : initMicrophone());
  $("#musicMode").addEventListener("change", async event => {
    await writeFrame(musicModeFrame(Number(event.target.value), state.sensitivity), true).catch(error => showToast(error.message));
  });
  $("#sensitivitySlider").addEventListener("input", event => {
    state.sensitivity = Number(event.target.value);
    $("#sensitivityOutput").textContent = `${state.sensitivity}%`;
    setRangeFill(event.target);
  });
  $("#sensitivitySlider").addEventListener("change", async () => {
    await writeFrame(sensitivityFrame(state.sensitivity)).catch(error => showToast(error.message));
  });
}

function hslToHex(h, s, l) {
  s /= 100;
  l /= 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = value => Math.round((value + m) * 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

async function init() {
  bindEvents();
  renderPaletteEditor(defaultScenes[0].palette);
  loadSceneEditor(defaultScenes[0]);
  renderScenes();
  setRangeFill($("#brightnessSlider"));
  setRangeFill($("#speedSlider"));
  $("#powerButton").classList.add("on");
  $("#colorPreview").style.background = state.color;

  const presets = ["#ff496c", "#ff9f43", "#ffd166", "#56d49a", "#66d9ef", "#9d86ff"];
  $("#quickPresets").replaceChildren(...presets.map((hex, index) => {
    const button = document.createElement("button");
    button.className = `swatch${index === 0 ? "" : ""}`;
    button.style.background = hex;
    button.title = hex;
    button.addEventListener("click", () => setFixedColor(hex));
    return button;
  }));

  try {
    const response = await fetch("./data/effects.json");
    state.effects = await response.json();
    $("#effectsCount").textContent = String(state.effects.filter(effect => effect.n >= 1 && effect.n <= 210).length);
    renderEffects();
    renderPopularEffects();
  } catch {
    showToast("Effect catalog could not be loaded");
  }

  if (navigator.bluetooth) $("#browserSupport").textContent = "Web Bluetooth available";
  else $("#browserSupport").textContent = "Demo only / unsupported";

  if (state.demo) setConnectionStatus("Demo controller", "Preview mode", "demo");
  else setConnectionStatus("Not connected", "Tap to connect", "disconnected");

  const hash = location.hash.replace("#", "");
  navigate(["home", "effects", "patterns", "music", "settings"].includes(hash) ? hash : "home");
  requestAnimationFrame(renderStrip);
  sendPatternLoop();

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" })
      .then(registration => registration.update())
      .catch(error => console.warn("Service worker update failed:", error));
  }
}

init();
