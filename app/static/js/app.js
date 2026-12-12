/**
 * WishBoard application shell.
 *
 * Left: hand-drawn canvas. Middle: four intent buttons. Right: a streaming
 * result workbench. There is deliberately no chat composer anywhere.
 */

import { SketchBoard } from "./board.js";
import { PRESET_DRAWINGS } from "./presets.js";
import { escapeHtml, renderActionPreview } from "./renderers.js";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const STAGES = ["capture", "vision", "compose", "render"];
const FALLBACK_PRESETS = [
  {
    id: "sketch-to-ui",
    index: 1,
    title: "草图变网页",
    subtitle: "SaaS 定价页",
    action: "ui",
    action_label: "生成交互原型",
    description: "几根歪歪扭扭的线框，变成能点击、能切换计费周期的定价页。",
    accent: "#5b61f6",
  },
  {
    id: "math-compound",
    index: 2,
    title: "手写公式演算",
    subtitle: "复利终值",
    action: "math",
    action_label: "识别公式并演算",
    description: "手写复利公式和一组参数，得到标准 LaTeX、84 期推导与精确结果。",
    accent: "#178a6b",
  },
  {
    id: "rough-to-architecture",
    index: 3,
    title: "乱线变架构图",
    subtitle: "订单系统",
    action: "diagram",
    action_label: "整理为标准图表",
    description: "几个方框和箭头，自动补齐成可缩放、可导出的 Mermaid 架构图。",
    accent: "#b46a15",
  },
  {
    id: "sticky-to-minutes",
    index: 4,
    title: "脑暴变纪要",
    subtitle: "引导优化复盘",
    action: "notes",
    action_label: "沉淀为会议纪要",
    description: "五张散落的会议便签，沉淀成带结论、负责人和截止日期的行动文档。",
    accent: "#bd4d72",
  },
];

const PALETTES = {
  pen: {
    label: "INK",
    colors: [
      ["#24231f", "墨黑"],
      ["#3e59c9", "钴蓝"],
      ["#23785c", "松绿"],
      ["#b86725", "赭橙"],
      ["#b84d68", "莓红"],
      ["#6c5bc4", "紫罗兰"],
    ],
    size: true,
  },
  highlighter: {
    label: "HIGHLIGHTER",
    colors: [
      ["#f0d35f", "暖黄"],
      ["#b8e986", "嫩绿"],
      ["#f4b8ca", "樱粉"],
      ["#a9d6f5", "雾蓝"],
      ["#f5c08f", "杏橙"],
    ],
    size: true,
  },
  note: {
    label: "STICKY",
    colors: [
      ["#fff0b2", "奶油黄"],
      ["#dce9ff", "天空蓝"],
      ["#ffdbe5", "樱花粉"],
      ["#ddf1d7", "薄荷绿"],
      ["#ffe3c4", "蜜桃橙"],
    ],
    size: false,
  },
  shapes: {
    label: "STROKE",
    colors: [
      ["#24231f", "墨黑"],
      ["#3e59c9", "钴蓝"],
      ["#23785c", "松绿"],
      ["#b86725", "赭橙"],
      ["#b84d68", "莓红"],
      ["#6c5bc4", "紫罗兰"],
    ],
    size: true,
  },
};

const STAGE_COPY = {
  capture: {
    title: "正在截取你的画布…",
    detail: "整理线条与便签，生成一张干净的画布快照。",
    demo: "快照仅在本地生成，不会离开这台机器。",
  },
  vision: {
    title: "正在读懂白板上的意图…",
    detail: "辨认布局、公式、节点和那些只有你懂的箭头。",
    demo: "DEMO 模式使用内置视觉编排，完全离线运行。",
  },
  compose: {
    title: "正在把草图变成结构…",
    detail: "按照你选择的意图，组织成可交付的结果。",
  },
  render: {
    title: "正在渲染最后的结果…",
    detail: "可交互、可复制、可导出，完成后自动留档。",
  },
};

const state = {
  config: {
    app_name: "WishBoard",
    version: "1.0.0",
    mode: "demo",
    live_available: false,
    model: null,
    demo_stage_delay_ms: 420,
  },
  mode: "demo",
  presets: [...FALLBACK_PRESETS],
  presetsById: new Map(FALLBACK_PRESETS.map((preset) => [preset.id, preset])),
  activePresetId: null,
  recommendedAction: null,
  sampleDismissed: false,
  currentTool: "pen",
  lastPaletteTool: null,
  elementCount: 0,
  generating: false,
  currentAction: null,
  controller: null,
  elapsedTimer: null,
  startedAt: 0,
  currentResult: null,
  previewCtx: null,
  currentView: "preview",
  fromSnapshot: false,
  lastThumbnail: null,
  lastAttempt: null,
  cancelled: false,
  snapshotCount: 0,
  snapshots: [],
  snapshotsLoading: false,
  archiveRequest: 0,
  renameTarget: null,
  confirmResolver: null,
};

let board = null;

const dom = {
  boardCanvas: $("#boardCanvas"),
  canvasWrap: $("#canvasWrap"),
  boardTitle: $("#boardTitle"),
  boardStatus: $("#boardStatus"),
  boardIntro: $("#boardIntro"),
  sampleNote: $("#sampleNote"),
  sampleNoteTitle: $("#sampleNoteTitle"),
  sampleHint: $(".sample-note-hint", $("#sampleNote")),
  clearButton: $("#clearButton"),
  undoButton: $("#undoButton"),
  redoButton: $("#redoButton"),
  zoomValue: $("#zoomValueButton"),
  zoomIn: $("#zoomInButton"),
  zoomOut: $("#zoomOutButton"),
  fitButton: $("#fitButton"),
  presetList: $("#presetList"),
  presetNav: $(".preset-nav"),
  modeSwitch: $("#modeSwitch"),
  modePill: $("#modePill"),
  modePillText: $("#modePillText"),
  modelChip: $("#modelChip"),
  statusLine: $("#statusLine"),
  resultStateCopy: $("#resultStateCopy"),
  snapshotCount: $("#snapshotCount"),
  panelHistoryDot: $("#panelHistoryDot"),
  archiveButton: $("#archiveButton"),
  panelHistoryButton: $("#panelHistoryButton"),
  saveSnapshotButton: $("#saveSnapshotButton"),
  stageTrack: $("#stageTrack"),
  stageItems: $$(".stage-item"),
  stageProgress: $("#stageProgress"),
  progressFill: $("#progressFill"),
  metricElapsed: $("#metricElapsed"),
  metricTokens: $("#metricTokens"),
  metricCost: $("#metricCost"),
  resultToolbar: $("#resultToolbar"),
  resultBody: $("#resultBody"),
  resultEmpty: $("#resultEmpty"),
  resultLoading: $("#resultLoading"),
  resultError: $("#resultError"),
  loadingTitle: $("#loadingTitle"),
  loadingDetail: $("#loadingDetail"),
  cancelGenerationButton: $("#cancelGenerationButton"),
  errorTitle: $("#errorTitle"),
  errorMessage: $("#errorMessage"),
  errorHint: $("#errorHint"),
  retryButton: $("#retryButton"),
  errorSecondaryButton: $("#errorSecondaryButton"),
  previewView: $("#previewView"),
  sourceView: $("#sourceView"),
  sourceCode: $("#sourceCode"),
  sourceLanguage: $("#sourceLanguage"),
  sourceMeta: $("#sourceMeta"),
  viewTabs: $$(".view-tab"),
  copyButton: $("#copyButton"),
  exportButton: $("#exportButton"),
  exportPngButton: $("#exportPngButton"),
  externalButton: $("#externalButton"),
  archiveStatus: $("#archiveStatus"),
  resultMeta: $("#resultMeta"),
  colorRow: $("#colorRow"),
  sizeRow: $("#sizeRow"),
  styleDock: $("#styleDock"),
  styleLabel: $("#styleLabel"),
  sampleDismiss: $("#dismissSampleNote"),
  archiveDialog: $("#archiveDialog"),
  archiveGrid: $("#archiveGrid"),
  archiveLoading: $("#archiveLoading"),
  archiveEmpty: $("#archiveEmpty"),
  archiveTotal: $("#archiveTotal"),
  confirmDialog: $("#confirmDialog"),
  confirmKicker: $("#confirmKicker"),
  confirmTitle: $("#confirmTitle"),
  confirmMessage: $("#confirmMessage"),
  confirmAccept: $("#confirmAccept"),
  confirmCancel: $("#confirmCancel"),
  renameDialog: $("#renameDialog"),
  renameForm: $("#renameForm"),
  renameInput: $("#renameInput"),
  liveHelpDialog: $("#liveHelpDialog"),
  toastHost: $("#toastHost"),
};

// --------------------------------------------------------------------- utils
class ApiError extends Error {
  constructor(message, { hint = "", code = "", status = 0 } = {}) {
    super(message);
    this.name = "ApiError";
    this.hint = hint;
    this.code = code;
    this.status = status;
  }
}

function formatDuration(milliseconds) {
  const ms = Number(milliseconds) || 0;
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
}

function formatTokens(value) {
  const number = Number(value) || 0;
  return new Intl.NumberFormat("en-US").format(number);
}

function formatCost(value) {
  const number = Number(value) || 0;
  if (!number) return "$0.0000";
  return `$${number.toFixed(number < 0.01 ? 5 : 4)}`;
}

function formatTime(iso) {
  if (!iso) return "刚刚";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "刚刚";
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function formatSnapshotDate(iso) {
  if (!iso) return "未知时间";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "未知时间";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(date)
    .replaceAll("/", ".");
}

function modelLabel(mode, model = null) {
  if (mode === "demo") return "DEMO ENGINE";
  return String(model || state.config.model || "VISION ENGINE")
    .toUpperCase()
    .slice(0, 26);
}

function modeLabel(mode) {
  return mode === "live" ? "LIVE" : "DEMO";
}

async function ensureFonts() {
  try {
    await Promise.all([
      document.fonts.load('400 22px "Caveat"'),
      document.fonts.load('600 22px "Caveat"'),
      document.fonts.load('500 15px "Manrope"'),
      document.fonts.load('700 15px "Manrope"'),
    ]);
    await document.fonts.ready;
  } catch {
    /* Local fallbacks still render correctly. */
  }
}

async function api(path, options = {}) {
  const { method = "GET", body = null, signal = null } = options;
  const response = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  if (!response.ok) throw await responseToError(response);
  if (response.status === 204) return null;
  return response.json();
}

async function responseToError(response) {
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    /* Non-JSON error response. */
  }
  const error = payload?.error || {};
  return new ApiError(error.message || `服务请求失败（HTTP ${response.status}）。`, {
    hint: error.hint || "",
    code: error.code || "http_error",
    status: response.status,
  });
}

function toast(message, { type = "info", hint = "", duration = 3800 } = {}) {
  const element = document.createElement("div");
  element.className = `toast toast-${type}`;
  const iconId = type === "error" || type === "warn" ? "i-alert" : type === "success" ? "i-check" : "i-spark";
  element.innerHTML = `
    <span class="toast-icon"><svg class="icon"><use href="#${iconId}"></use></svg></span>
    <span class="toast-content"><strong></strong>${hint ? "<small></small>" : ""}</span>
    <button type="button" aria-label="关闭提示"><svg class="icon"><use href="#i-close"></use></svg></button>
  `;
  $("strong", element).textContent = message;
  if (hint) $("small", element).textContent = hint;
  const dismiss = () => {
    element.classList.add("is-leaving");
    setTimeout(() => element.remove(), 220);
  };
  $("button", element).addEventListener("click", dismiss);
  while (dom.toastHost.children.length >= 3) dom.toastHost.firstElementChild.remove();
  dom.toastHost.appendChild(element);
  requestAnimationFrame(() => element.classList.add("is-visible"));
  if (duration) setTimeout(dismiss, duration);
  return element;
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function downloadText(filename, content, mimeType) {
  downloadBlob(filename, new Blob([content], { type: `${mimeType};charset=utf-8` }));
}

async function copyToClipboard(text) {
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  if (!ok) throw new Error("clipboard unavailable");
}

// ---------------------------------------------------------------- board setup
function initializeBoard() {
  board = new SketchBoard({
    canvas: dom.boardCanvas,
    container: dom.canvasWrap,
    onState: handleBoardState,
  });
  board.setColor("#24231f");
  board.setSizeLevel(1);
}

function handleBoardState(next) {
  state.elementCount = next.elementCount;
  state.currentTool = next.tool;
  dom.boardStatus.textContent = next.elementCount ? `${next.elementCount} 个笔迹` : "可绘制";
  dom.undoButton.disabled = next.undoCount === 0;
  dom.redoButton.disabled = next.redoCount === 0;
  dom.zoomValue.textContent = `${Math.round(next.zoom * 100)}%`;
  dom.boardIntro.classList.toggle("is-hidden", next.elementCount > 0);
  dom.boardIntro.setAttribute("aria-hidden", String(next.elementCount > 0));

  if (next.elementCount === 0 && state.activePresetId) {
    state.activePresetId = null;
    state.recommendedAction = null;
    state.sampleDismissed = false;
    dom.boardTitle.textContent = "未命名白板";
    updatePresetSelection(null);
  }

  syncToolUI(next.tool);
}

function syncToolUI(tool) {
  $$(".tool-button[data-tool]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.tool === tool);
    button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
  });

  const paletteKey = tool === "pen" || tool === "highlighter" ? tool : tool === "note" ? "note" : "shapes";
  if (state.lastPaletteTool !== paletteKey) {
    renderPalette(paletteKey);
    state.lastPaletteTool = paletteKey;
  }

  const palette = PALETTES[paletteKey];
  const hidden = tool === "hand" || tool === "eraser";
  dom.styleDock.classList.toggle("is-hidden", hidden);
  dom.styleLabel.textContent = palette.label;
  dom.sizeRow.hidden = !palette.size;
  dom.styleDock.classList.toggle("is-note-style", tool === "note");

  const activeColor =
    tool === "highlighter"
      ? board?.highlighterColor
      : tool === "note"
        ? board?.stickyColor
        : board?.color;
  $$(".swatch-button", dom.colorRow).forEach((swatch) => {
    swatch.classList.toggle("is-active", swatch.dataset.color === activeColor);
    swatch.setAttribute("aria-pressed", String(swatch.dataset.color === activeColor));
  });
  $$(".size-button", dom.sizeRow).forEach((button) => {
    const active = Number(button.dataset.size) === board?.sizeLevel;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function renderPalette(paletteKey) {
  const palette = PALETTES[paletteKey] || PALETTES.pen;
  dom.colorRow.innerHTML = palette.colors
    .map(
      ([color, label]) =>
        `<button class="swatch-button" type="button" data-color="${color}" title="${label}" aria-label="${label}" style="--swatch:${color}" aria-pressed="false"><span></span></button>`,
    )
    .join("");
}

// --------------------------------------------------------------- preset state
function getPreset(presetId) {
  if (!presetId) return null;
  return state.presetsById.get(presetId) || FALLBACK_PRESETS.find((preset) => preset.id === presetId) || null;
}

function syncPresetMetadata(presets) {
  if (!Array.isArray(presets) || !presets.length) return;
  state.presets = presets;
  state.presetsById = new Map(presets.map((preset) => [preset.id, preset]));
  presets.forEach((preset) => {
    const card = $(`[data-preset="${CSS.escape(preset.id)}"]`, dom.presetList);
    if (!card) return;
    card.style.setProperty("--preset-accent", preset.accent || "#5b61f6");
    card.dataset.action = preset.action;
    const title = $("strong", card);
    const subtitle = $("small", card);
    if (title) title.textContent = preset.title;
    if (subtitle) subtitle.textContent = preset.subtitle;
    card.title = preset.description || preset.title;
  });
}

async function loadPresets() {
  try {
    const data = await api("/api/presets");
    syncPresetMetadata(data.items);
  } catch {
    /* The static four cards remain fully usable. */
  }
}

function updatePresetSelection(preset) {
  $$(".preset-card", dom.presetList).forEach((card) => {
    const active = !!preset && card.dataset.preset === preset.id;
    card.classList.toggle("is-active", active);
    card.setAttribute("aria-pressed", String(active));
  });
  $$(".wish-button").forEach((button) => {
    const recommended = !!preset && button.dataset.action === preset.action;
    button.classList.toggle("is-recommended", recommended);
    if (recommended) button.dataset.recommendation = "推荐";
    else delete button.dataset.recommendation;
  });
  if (!preset) {
    dom.sampleNote.hidden = true;
    return;
  }
  dom.sampleNote.hidden = state.sampleDismissed;
  dom.sampleNoteTitle.textContent = `${String(preset.index).padStart(2, "0")} ${preset.title} · ${preset.subtitle}`;
  dom.sampleHint.textContent = `点击「${preset.action_label}」→`;
}

async function loadPreset(presetId) {
  if (state.generating) return;
  const preset = getPreset(presetId);
  const drawing = PRESET_DRAWINGS[presetId];
  if (!preset || !drawing) {
    toast("这个示例没有加载成功。", { type: "error", hint: "请刷新页面后再试一次。" });
    return;
  }
  await ensureFonts();
  state.sampleDismissed = false;
  board.loadElements(drawing.elements, { fit: true, history: true });
  state.activePresetId = preset.id;
  state.recommendedAction = preset.action;
  dom.boardTitle.textContent = preset.subtitle || drawing.title;
  updatePresetSelection(preset);
  resetWorkbench();
  dom.boardIntro.classList.add("is-hidden");
  dom.sampleNote.hidden = false;
  // Fit again on the next frame in case the initial container size was still settling.
  requestAnimationFrame(() => board.fitToContent());
}

// ------------------------------------------------------------------- mode UI
function applyRuntimeMode(config = {}) {
  state.config = { ...state.config, ...config };
  state.mode = state.config.mode === "live" ? "live" : "demo";
  dom.modeSwitch.dataset.mode = state.mode;
  $$("[data-mode]", dom.modeSwitch).forEach((button) => {
    const active = button.dataset.mode === state.mode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  const liveButton = $('[data-mode="live"]', dom.modeSwitch);
  const liveReady = !!state.config.live_available;
  if (liveButton) {
    liveButton.classList.toggle("is-locked", !liveReady);
    liveButton.title = liveReady
      ? "切换到真实视觉模型模式"
      : "尚未配置 API Key，点击查看 LIVE 模式配置说明";
  }
  dom.modePill.classList.toggle("is-live", state.mode === "live");
  dom.modePillText.textContent = state.mode === "live" ? "LIVE MODE" : "DEMO MODE";
  if (!state.generating && !state.currentResult) {
    dom.modelChip.textContent = modelLabel(state.mode);
    dom.resultStateCopy.textContent =
      state.mode === "live" ? "VISION API · READY" : "OFFLINE · READY";
    dom.statusLine.textContent = "等待第一次许愿";
  }
}

async function switchMode(nextMode) {
  if (state.generating || nextMode === state.mode) return;
  if (nextMode === "live" && !state.config.live_available) {
    showDialog(dom.liveHelpDialog);
    return;
  }
  const buttons = $$("[data-mode]", dom.modeSwitch);
  buttons.forEach((button) => {
    button.disabled = true;
  });
  dom.modeSwitch.classList.add("is-switching");
  try {
    const config = await api("/api/mode", { method: "POST", body: { mode: nextMode } });
    applyRuntimeMode(config);
    toast(nextMode === "live" ? "已切换到 LIVE 模式。" : "已切换到离线 DEMO 模式。", {
      type: "success",
      hint: nextMode === "live" ? "下一次许愿会调用你配置的视觉模型。" : "不会发出任何外网请求。",
      duration: 2600,
    });
  } catch (error) {
    toast(error.message || "模式切换失败。", { type: "error", hint: error.hint || "" });
  } finally {
    buttons.forEach((button) => {
      button.disabled = false;
    });
    dom.modeSwitch.classList.remove("is-switching");
  }
}

async function loadConfig() {
  try {
    const config = await api("/api/config");
    applyRuntimeMode(config);
  } catch {
    applyRuntimeMode({ mode: "demo" });
  }
}

// ---------------------------------------------------------------- generation
function beginGenerationChrome(action) {
  state.generating = true;
  state.currentAction = action;
  state.currentResult = null;
  state.previewCtx = null;
  state.cancelled = false;
  dom.sampleNote.hidden = true;
  document.body.classList.add("is-generating");
  board.setInteractionLocked(true);
  $$(".wish-button").forEach((button) => {
    button.disabled = true;
    button.classList.toggle("is-running", button.dataset.action === action);
  });
  $$(".preset-card", dom.presetList).forEach((card) => {
    card.disabled = true;
  });
  $$("[data-mode]", dom.modeSwitch).forEach((button) => {
    button.disabled = true;
  });
  dom.clearButton.disabled = true;
  dom.saveSnapshotButton.disabled = true;

  resetStageTrack();
  setStageVisual(0, "active", 6);
  updateStageCopy("capture");
  dom.metricElapsed.textContent = "0.0s";
  dom.metricTokens.textContent = "…";
  dom.metricCost.textContent = "…";
  dom.resultStateCopy.textContent = "GENERATING · 01/04";
  dom.statusLine.textContent = "阶段 1/4 · 截取画布";
  dom.modelChip.textContent = modelLabel(state.mode);
  setResultPhase("loading");
  dom.cancelGenerationButton.disabled = false;
  startElapsedTimer();
}

function endGenerationChrome() {
  state.generating = false;
  state.controller = null;
  state.currentAction = null;
  stopElapsedTimer();
  document.body.classList.remove("is-generating");
  board.setInteractionLocked(false);
  $$(".wish-button").forEach((button) => {
    button.disabled = false;
    button.classList.remove("is-running");
  });
  $$(".preset-card", dom.presetList).forEach((card) => {
    card.disabled = false;
  });
  $$("[data-mode]", dom.modeSwitch).forEach((button) => {
    button.disabled = false;
  });
  dom.clearButton.disabled = false;
  dom.saveSnapshotButton.disabled = !state.currentResult;
  dom.cancelGenerationButton.disabled = false;
  handleBoardState({
    elementCount: board.elements.length,
    tool: board.tool,
    undoCount: board.undoStack.length,
    redoCount: board.redoStack.length,
    zoom: board.zoom,
  });
}

function startElapsedTimer() {
  stopElapsedTimer();
  state.startedAt = performance.now();
  state.elapsedTimer = setInterval(() => {
    if (!state.generating) return;
    const elapsed = performance.now() - state.startedAt;
    dom.metricElapsed.textContent = formatDuration(elapsed);
  }, 100);
}

function stopElapsedTimer() {
  if (state.elapsedTimer) clearInterval(state.elapsedTimer);
  state.elapsedTimer = null;
}

function resetStageTrack() {
  dom.stageItems.forEach((item, index) => {
    item.classList.remove("is-active", "is-done", "is-failed");
    item.classList.toggle("is-first", index === 0);
  });
  dom.progressFill.style.width = "0%";
  dom.stageProgress.setAttribute("aria-valuenow", "0");
}

function setStageVisual(index, status, progress) {
  dom.stageItems.forEach((item, itemIndex) => {
    item.classList.toggle("is-done", itemIndex < index || (itemIndex === index && status === "done"));
    item.classList.toggle("is-active", itemIndex === index && status === "active");
    item.classList.toggle("is-failed", itemIndex === index && status === "failed");
  });
  if (typeof progress === "number") {
    dom.progressFill.style.width = `${progress}%`;
    dom.stageProgress.setAttribute("aria-valuenow", String(progress));
  }
}

function updateStageCopy(stage, isLive = false) {
  const copy = STAGE_COPY[stage] || STAGE_COPY.capture;
  dom.loadingTitle.textContent = copy.title;
  dom.loadingDetail.textContent = stage === "capture" && isLive ? "画布会以 PNG 发送给你配置的视觉模型。" : copy.demo && !isLive ? copy.demo : copy.detail;
}

function applyStageEvent(data) {
  const index = STAGES.indexOf(data.stage);
  if (index < 0) return;
  if (data.status === "active") {
    setStageVisual(index, "active", data.progress ?? 6);
    updateStageCopy(data.stage, state.mode === "live");
    dom.resultStateCopy.textContent = `GENERATING · ${String(index + 1).padStart(2, "0")}/04`;
    dom.statusLine.textContent = `阶段 ${index + 1}/4 · ${data.label}`;
  } else if (data.status === "done") {
    setStageVisual(index, "done", data.progress ?? Math.round(((index + 1) / 4) * 100));
    dom.resultStateCopy.textContent = `GENERATING · ${String(Math.min(index + 2, 4)).padStart(2, "0")}/04`;
    if (index < 3) {
      dom.loadingTitle.textContent = STAGE_COPY[STAGES[index + 1]].title;
      dom.loadingDetail.textContent = STAGE_COPY[STAGES[index + 1]].detail;
    }
  }
  if (typeof data.elapsed_ms === "number") {
    dom.metricElapsed.textContent = formatDuration(data.elapsed_ms);
  }
}

function markStagesDone() {
  dom.stageItems.forEach((item) => {
    item.classList.remove("is-active", "is-failed");
    item.classList.add("is-done");
  });
  dom.progressFill.style.width = "100%";
  dom.stageProgress.setAttribute("aria-valuenow", "100");
}

function setResultPhase(phase) {
  dom.resultEmpty.hidden = phase !== "empty";
  dom.resultLoading.hidden = phase !== "loading";
  dom.resultError.hidden = phase !== "error";
  dom.previewView.hidden = phase !== "result" || state.currentView !== "preview";
  dom.sourceView.hidden = phase !== "result" || state.currentView !== "source";
  dom.resultToolbar.hidden = phase !== "result";
  if (phase !== "loading") dom.cancelGenerationButton.disabled = true;
  if (phase === "result") syncViewTabs();
}

function resetMetrics() {
  dom.metricElapsed.textContent = "—";
  dom.metricTokens.textContent = "—";
  dom.metricCost.textContent = "—";
}

function resetWorkbench() {
  stopElapsedTimer();
  state.currentResult = null;
  state.previewCtx = null;
  state.fromSnapshot = false;
  state.currentView = "preview";
  dom.previewView.innerHTML = "";
  dom.sourceCode.textContent = "";
  dom.sourceLanguage.textContent = "HTML";
  dom.sourceMeta.textContent = "通过严格清洗后展示";
  dom.saveSnapshotButton.disabled = true;
  dom.externalButton.hidden = true;
  dom.exportPngButton.hidden = true;
  dom.copyButton.title = "复制结果";
  dom.exportButton.title = "导出文件";
  dom.copyButton.disabled = false;
  dom.exportButton.disabled = false;
  resetStageTrack();
  resetMetrics();
  setResultPhase("empty");
  dom.modelChip.textContent = modelLabel(state.mode);
  dom.statusLine.textContent = "等待第一次许愿";
  dom.resultStateCopy.textContent = state.mode === "live" ? "VISION API · READY" : "OFFLINE · READY";
  dom.archiveStatus.innerHTML =
    '<svg class="icon"><use href="#i-database"></use></svg><span>生成后自动存入 SQLite 快照库</span>';
  dom.resultMeta.textContent = "等待输入";
  syncViewTabs();
}

function syncViewTabs() {
  dom.viewTabs.forEach((tab) => {
    const active = tab.dataset.view === state.currentView;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
  });
}

function switchResultView(view) {
  state.currentView = view === "source" ? "source" : "preview";
  const isResult = !!state.currentResult;
  dom.previewView.hidden = !isResult || state.currentView !== "preview";
  dom.sourceView.hidden = !isResult || state.currentView !== "source";
  dom.resultToolbar.hidden = !isResult;
  syncViewTabs();
  if (state.currentResult) {
    dom.copyButton.title = copyLabel(state.currentResult);
  }
  if (state.currentView === "source") dom.sourceView.scrollTop = 0;
}

async function runGeneration(action) {
  if (state.generating) return;
  if (!state.elementCount) {
    toast("画布还是空的。", { type: "warn", hint: "先随手画两笔，或从顶部加载一个灵感白板。" });
    dom.boardIntro.classList.add("is-shaking");
    setTimeout(() => dom.boardIntro.classList.remove("is-shaking"), 600);
    return;
  }

  if (state.mode === "demo") {
    const preset = getPreset(state.activePresetId);
    if (!preset) {
      toast("DEMO 模式需要先加载一个内置案例。", {
        type: "warn",
        hint: "点击顶部的 4 张灵感白板之一，或切换到 LIVE 模式处理自由手绘。",
      });
      dom.presetNav.classList.add("needs-example");
      setTimeout(() => dom.presetNav.classList.remove("needs-example"), 2200);
      return;
    }
    if (preset.action !== action) {
      toast(`这个示例对应「${preset.action_label}」。`, {
        type: "warn",
        hint: `点击中间标注“推荐”的按钮，或切换 LIVE 模式后处理任意画布。`,
      });
      const recommended = $(`.wish-button[data-action="${preset.action}"]`);
      recommended?.classList.add("needs-attention");
      setTimeout(() => recommended?.classList.remove("needs-attention"), 1600);
      return;
    }
  }

  state.lastAttempt = { action };
  await executeGeneration(action);
}

async function executeGeneration(action) {
  if (state.generating) return;
  board.commitNoteEditor();
  beginGenerationChrome(action);
  state.lastAttempt = { action };
  let result = null;
  let resultReady = false;
  try {
    const thumbnail = board.exportImage({
      maxWidth: 640,
      maxHeight: 440,
      padding: 32,
      format: "image/jpeg",
      quality: 0.82,
    });
    state.lastThumbnail = thumbnail;
    const image =
      state.mode === "live"
        ? board.exportImage({ maxWidth: 1440, maxHeight: 1200, padding: 52, format: "image/png" })
        : null;
    const preset = getPreset(state.activePresetId);
    const payload = {
      action,
      preset_id: state.activePresetId,
      image,
      thumbnail,
      board: board.toBoardPayload({
        presetId: state.activePresetId,
        title: preset?.subtitle || dom.boardTitle.textContent,
      }),
    };

    const controller = new AbortController();
    state.controller = controller;
    const response = await fetch("/api/generate/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) throw await responseToError(response);
    if (!response.body) {
      throw new ApiError("浏览器不支持流式结果。", { hint: "请使用较新的 Chrome、Edge 或 Safari。" });
    }

    await consumeSSE(response, async (event, data) => {
      if (event === "stage") {
        applyStageEvent(data);
      } else if (event === "error") {
        throw new ApiError(data.message || "生成失败。", {
          hint: data.hint || "",
          code: data.code || "generation_error",
          status: data.status_code || 502,
        });
      } else if (event === "result") {
        result = data;
        await displayGenerationResult(data);
        resultReady = true;
      }
    });

    if (!result) {
      throw new ApiError("生成流提前结束，没有得到结果。", {
        hint: "请重试一次；若问题持续，请查看服务端日志。",
        code: "stream_ended",
      });
    }
  } catch (error) {
    if (resultReady) {
      // The result already landed and is safe; a trailing socket hiccup must
      // not replace a perfectly good output with an error screen.
      return;
    }
    if (error.name === "AbortError" || state.cancelled) {
      showGenerationError(
        new ApiError("这次许愿已取消。", {
          hint: "画布没有变化，你可以随时重新选择意图。",
          code: "cancelled",
        }),
        { cancelled: true },
      );
    } else {
      showGenerationError(error);
    }
  } finally {
    endGenerationChrome();
  }
}

function showGenerationError(error, { cancelled = false } = {}) {
  state.currentResult = null;
  state.previewCtx = null;
  state.fromSnapshot = false;
  dom.previewView.innerHTML = "";
  dom.saveSnapshotButton.disabled = true;
  dom.externalButton.hidden = true;
  dom.exportPngButton.hidden = true;
  const active = $(".stage-item.is-active");
  active?.classList.remove("is-active");
  active?.classList.add("is-failed");
  if (!active) {
    const first = $(".stage-item");
    first?.classList.add("is-failed");
  }
  stopElapsedTimer();
  setResultPhase("error");
  dom.errorTitle.textContent = cancelled ? "这次许愿已取消" : "这次没有生成成功";
  dom.errorMessage.textContent = error.message || "未知错误，请稍后重试。";
  dom.errorHint.textContent = error.hint || "";
  dom.errorHint.hidden = !error.hint;
  dom.resultStateCopy.textContent = cancelled ? "CANCELLED · READY" : "FAILED · RETRY";
  dom.statusLine.textContent = cancelled ? "生成已取消" : "生成中断，可重试";
  dom.archiveStatus.innerHTML =
    '<svg class="icon"><use href="#i-database"></use></svg><span>本次没有写入快照库</span>';
  dom.resultMeta.textContent = `${modeLabel(state.mode)} · ${cancelled ? "CANCELLED" : "ERROR"}`;
  dom.metricTokens.textContent = "—";
  dom.metricCost.textContent = "—";
  dom.modelChip.textContent = modelLabel(state.mode);
  if (!cancelled && error instanceof ApiError && error.status === 401) {
    dom.errorHint.textContent = "请检查 .env 中的 API Key 与服务端日志。";
  }
}

function cancelGeneration() {
  if (!state.generating || !state.controller) return;
  state.cancelled = true;
  dom.cancelGenerationButton.disabled = true;
  state.controller.abort();
}

async function consumeSSE(response, onEvent) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  const handleBlock = async (raw) => {
    const lines = raw.split("\n");
    let event = "message";
    const dataLines = [];
    for (const rawLine of lines) {
      const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (!dataLines.length) return;
    let data;
    try {
      data = JSON.parse(dataLines.join("\n"));
    } catch {
      throw new ApiError("流式结果格式异常。", { hint: "请刷新页面后重试。" });
    }
    await onEvent(event, data);
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.match(/\r?\n\r?\n/);
      while (boundary) {
        const raw = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        await handleBlock(raw);
        boundary = buffer.match(/\r?\n\r?\n/);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) await handleBlock(buffer);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* already released */
    }
  }
}

async function displayGenerationResult(result) {
  state.currentResult = result;
  state.fromSnapshot = false;
  const metrics = result.metrics || {};
  markStagesDone();
  stopElapsedTimer();
  dom.metricElapsed.textContent = formatDuration(metrics.elapsed_ms);
  dom.metricTokens.textContent = formatTokens(metrics.total_tokens);
  dom.metricCost.textContent = formatCost(metrics.estimated_cost_usd);
  dom.modelChip.textContent = result.mode === "demo" ? "DEMO ENGINE" : modelLabel("live", result.model);
  dom.statusLine.textContent = result.snapshot_id ? "生成完成 · 已自动存档" : "生成完成";
  dom.resultStateCopy.textContent = `${modeLabel(result.mode)} · COMPLETE`;
  dom.archiveStatus.innerHTML = result.snapshot_id
    ? `<svg class="icon"><use href="#i-check"></use></svg><span>已自动存入 SQLite · ${escapeHtml(result.snapshot_id.slice(-8))}</span>`
    : '<svg class="icon"><use href="#i-alert"></use></svg><span>结果已生成，但快照写入失败</span>';
  dom.resultMeta.textContent = `${modeLabel(result.mode)} · ${formatTime(result.created_at)} · ${formatDuration(metrics.elapsed_ms)}`;
  dom.saveSnapshotButton.disabled = false;
  dom.copyButton.disabled = false;
  dom.exportButton.disabled = false;
  dom.copyButton.title = copyLabel(result);
  dom.exportButton.title = exportTitle(result);
  dom.externalButton.hidden = result.preview_type !== "html";
  dom.exportPngButton.hidden = result.preview_type !== "diagram";
  updateSourceView(result);
  state.currentView = "preview";
  setResultPhase("result");
  dom.previewView.innerHTML = '<div class="preview-rendering"><span></span><p>正在把结果放到工作台…</p></div>';
  dom.resultBody.classList.remove("is-source-visible");
  try {
    state.previewCtx = await renderActionPreview(result, dom.previewView);
  } catch {
    state.currentView = "source";
    switchResultView("source");
    dom.previewView.innerHTML = "";
    toast("实时预览渲染失败，已为你切换到原始输出。", { type: "warn" });
  }
  refreshSnapshotCount();
}

function updateSourceView(result) {
  const language = {
    html: "HTML / CSS / JS",
    math: "LATEX · MARKDOWN",
    diagram: "MERMAID",
    markdown: "MARKDOWN",
  }[result.preview_type] || "SOURCE";
  dom.sourceLanguage.textContent = language;
  dom.sourceMeta.textContent =
    result.preview_type === "html"
      ? "严格 CSP · sandbox iframe 隔离"
      : result.preview_type === "diagram"
        ? "安全 Mermaid 严格模式"
        : "原始输出 · 严格校验后展示";
  dom.sourceCode.textContent = result.source || "";
}

async function showSnapshotResult(detail, { restoreBoard = false } = {}) {
  const result = detail?.result;
  if (!result || !result.preview_type || !result.payload) {
    toast("这份快照的结果格式不完整。", { type: "error", hint: "画布仍可单独恢复。" });
    return;
  }
  if (restoreBoard) {
    const elements = Array.isArray(detail.board?.elements) ? detail.board.elements : [];
    board.loadElements(elements, { fit: true, history: true });
    state.activePresetId = detail.preset_id || null;
    const preset = getPreset(state.activePresetId);
    state.recommendedAction = preset?.action || detail.action || null;
    state.sampleDismissed = false;
    dom.boardTitle.textContent = preset?.subtitle || detail.board?.title || "恢复的白板";
    updatePresetSelection(preset);
    dom.sampleNote.hidden = !preset;
  }
  await ensureFonts();
  closeDialog(dom.archiveDialog);
  await displayGenerationResult(result);
  state.fromSnapshot = true;
  dom.resultStateCopy.textContent = "HISTORY · SNAPSHOT";
  dom.statusLine.textContent = restoreBoard ? "已恢复画布与历史结果" : "正在查看历史快照";
  dom.archiveStatus.innerHTML =
    '<svg class="icon"><use href="#i-history"></use></svg><span>历史快照 · 可随时恢复画布</span>';
  dom.saveSnapshotButton.disabled = false;
  if (restoreBoard) toast("画布与结果已恢复。", { type: "success", duration: 2600 });
}

// ----------------------------------------------------------------- snapshots
function updateSnapshotUI() {
  const display = state.snapshotCount > 99 ? "99+" : String(state.snapshotCount);
  dom.snapshotCount.textContent = display;
  dom.archiveTotal.textContent = `${state.snapshotCount} ${state.snapshotCount === 1 ? "SNAPSHOT" : "SNAPSHOTS"}`;
  dom.panelHistoryDot.hidden = state.snapshotCount === 0;
}

async function refreshSnapshotCount() {
  try {
    const data = await api("/api/snapshots?limit=1");
    state.snapshotCount = data.total;
    updateSnapshotUI();
    if (dom.archiveDialog.open) await refreshSnapshots();
  } catch {
    /* Archive count is non-critical. */
  }
}

async function refreshSnapshots() {
  const request = ++state.archiveRequest;
  state.snapshotsLoading = true;
  dom.archiveLoading.hidden = false;
  dom.archiveGrid.innerHTML = "";
  dom.archiveEmpty.hidden = true;
  try {
    const data = await api("/api/snapshots?limit=60");
    if (request !== state.archiveRequest) return;
    state.snapshots = data.items;
    state.snapshotCount = data.total;
    updateSnapshotUI();
    renderSnapshotGrid();
  } catch (error) {
    if (request !== state.archiveRequest) return;
    dom.archiveLoading.hidden = true;
    dom.archiveEmpty.hidden = false;
    toast(error.message || "无法读取快照库。", { type: "error", hint: error.hint || "请确认服务端正在运行。" });
  } finally {
    if (request === state.archiveRequest) {
      state.snapshotsLoading = false;
      dom.archiveLoading.hidden = true;
    }
  }
}

function renderSnapshotGrid() {
  dom.archiveGrid.innerHTML = "";
  if (!state.snapshots.length) {
    dom.archiveEmpty.hidden = false;
    return;
  }
  dom.archiveEmpty.hidden = true;
  dom.archiveGrid.innerHTML = state.snapshots
    .map((snapshot) => {
      const modeClass = snapshot.mode === "live" ? "is-live" : "is-demo";
      return `
        <article class="snapshot-card" data-snapshot-id="${escapeHtml(snapshot.id)}">
          <div class="snapshot-thumb">
            <img src="${escapeHtml(snapshot.thumbnail || "")}" alt="${escapeHtml(snapshot.title)}的画布缩略图" loading="lazy">
            <span class="snapshot-mode ${modeClass}">${escapeHtml(modeLabel(snapshot.mode))}</span>
            <span class="snapshot-action-label">${escapeHtml(snapshot.action_label || snapshot.action)}</span>
          </div>
          <div class="snapshot-info">
            <div class="snapshot-title-row">
              <div>
                <span class="snapshot-time">${escapeHtml(formatSnapshotDate(snapshot.created_at))}</span>
                <h3 title="${escapeHtml(snapshot.title)}">${escapeHtml(snapshot.title)}</h3>
              </div>
              <button class="snapshot-icon-button" type="button" data-snapshot-action="rename" title="重命名" aria-label="重命名快照">
                <svg class="icon"><use href="#i-pencil"></use></svg>
              </button>
            </div>
            <div class="snapshot-card-actions">
              <button class="snapshot-primary" type="button" data-snapshot-action="restore">
                <svg class="icon"><use href="#i-refresh"></use></svg>恢复画布
              </button>
              <button class="snapshot-secondary" type="button" data-snapshot-action="view">查看结果</button>
              <button class="snapshot-icon-button danger" type="button" data-snapshot-action="delete" title="删除" aria-label="删除快照">
                <svg class="icon"><use href="#i-trash"></use></svg>
              </button>
            </div>
          </div>
        </article>`;
    })
    .join("");
}

function openArchive() {
  if (state.generating) {
    toast("结果生成中，稍等一下再看快照库。", { type: "info", duration: 2000 });
    return;
  }
  showDialog(dom.archiveDialog);
  refreshSnapshots();
}

async function handleArchiveAction(action, snapshotId, button) {
  const summary = state.snapshots.find((item) => item.id === snapshotId);
  if (!summary) return;
  if (action === "rename") {
    openRenameDialog(summary);
    return;
  }
  if (action === "delete") {
    const confirmed = await askConfirmation({
      kicker: "DELETE SNAPSHOT",
      title: "删除这份快照？",
      message: `「${summary.title}」将从 SQLite 中永久删除，画布和生成结果都会消失。`,
      confirmLabel: "确认删除",
    });
    if (!confirmed) return;
    try {
      await api(`/api/snapshots/${encodeURIComponent(snapshotId)}`, { method: "DELETE" });
      toast("快照已删除。", { type: "success", duration: 2200 });
      await refreshSnapshots();
    } catch (error) {
      toast(error.message || "删除失败。", { type: "error", hint: error.hint || "" });
    }
    return;
  }
  if (action === "view" || action === "restore") {
    const card = button.closest(".snapshot-card");
    card?.classList.add("is-busy");
    try {
      const detail = await api(`/api/snapshots/${encodeURIComponent(snapshotId)}`);
      await showSnapshotResult(detail, { restoreBoard: action === "restore" });
    } catch (error) {
      toast(error.message || "无法读取快照。", { type: "error", hint: error.hint || "" });
    } finally {
      card?.classList.remove("is-busy");
    }
  }
}

async function saveCurrentSnapshot() {
  if (!state.currentResult || state.generating) return;
  dom.saveSnapshotButton.disabled = true;
  try {
    const thumbnail = board.exportImage({
      maxWidth: 640,
      maxHeight: 440,
      padding: 32,
      format: "image/jpeg",
      quality: 0.82,
    });
    const preset = getPreset(state.activePresetId);
    const detail = await api("/api/snapshots", {
      method: "POST",
      body: {
        title: state.currentResult.title.slice(0, 120),
        action: state.currentResult.action,
        mode: state.currentResult.mode,
        preset_id: state.activePresetId,
        thumbnail,
        result: state.currentResult,
        board: board.toBoardPayload({
          presetId: state.activePresetId,
          title: preset?.subtitle || dom.boardTitle.textContent,
        }),
      },
    });
    state.currentResult.snapshot_id = detail.id;
    state.snapshotCount += 1;
    updateSnapshotUI();
    dom.archiveStatus.innerHTML = `<svg class="icon"><use href="#i-check"></use></svg><span>已手动保存 · ${escapeHtml(detail.id.slice(-8))}</span>`;
    toast("已保存到白板快照库。", { type: "success", duration: 2400 });
    refreshSnapshotCount();
  } catch (error) {
    toast(error.message || "保存快照失败。", { type: "error", hint: error.hint || "" });
  } finally {
    dom.saveSnapshotButton.disabled = !state.currentResult;
  }
}

// ------------------------------------------------------------------- dialogs
function showDialog(dialog) {
  if (!dialog) return;
  if (dialog.open) return;
  try {
    dialog.showModal();
  } catch {
    dialog.setAttribute("open", "");
  }
}

function closeDialog(dialog) {
  if (!dialog) return;
  if (dialog.open) dialog.close();
  else dialog.removeAttribute("open");
}

function askConfirmation({ kicker = "CONFIRM", title, message, confirmLabel = "确认" }) {
  if (state.confirmResolver) {
    const previous = state.confirmResolver;
    state.confirmResolver = null;
    previous(false);
  }
  dom.confirmKicker.textContent = kicker;
  dom.confirmTitle.textContent = title;
  dom.confirmMessage.textContent = message;
  dom.confirmAccept.textContent = confirmLabel;
  showDialog(dom.confirmDialog);
  return new Promise((resolve) => {
    state.confirmResolver = resolve;
  });
}

function settleConfirmation(result) {
  const resolver = state.confirmResolver;
  state.confirmResolver = null;
  closeDialog(dom.confirmDialog);
  if (resolver) resolver(result);
}

function openRenameDialog(snapshot) {
  state.renameTarget = snapshot;
  dom.renameInput.value = snapshot.title;
  showDialog(dom.renameDialog);
  requestAnimationFrame(() => {
    dom.renameInput.focus();
    dom.renameInput.select();
  });
}

async function submitRename(event) {
  event.preventDefault();
  if (!state.renameTarget) return;
  const title = dom.renameInput.value.trim();
  if (!title) return;
  const submit = $('button[type="submit"]', dom.renameForm);
  submit.disabled = true;
  try {
    await api(`/api/snapshots/${encodeURIComponent(state.renameTarget.id)}`, {
      method: "PATCH",
      body: { title },
    });
    closeDialog(dom.renameDialog);
    toast("快照标题已更新。", { type: "success", duration: 2200 });
    await refreshSnapshots();
    state.renameTarget = null;
  } catch (error) {
    toast(error.message || "重命名失败。", { type: "error", hint: error.hint || "" });
  } finally {
    submit.disabled = false;
  }
}

// -------------------------------------------------------------------- outputs
function copyLabel(result) {
  if (state.currentView === "source") return "复制原始输出";
  return {
    html: "复制 HTML",
    math: "复制 LaTeX",
    diagram: "复制 Mermaid",
    markdown: "复制 Markdown",
  }[result.preview_type] || "复制结果";
}

function exportTitle(result) {
  return {
    html: "导出 HTML",
    math: "导出 Markdown",
    diagram: "导出 SVG",
    markdown: "导出 Markdown",
  }[result.preview_type] || "导出文件";
}

function getCopyContent(result) {
  if (state.currentView === "source") return result.source || "";
  if (result.preview_type === "html") return result.source || "";
  if (result.preview_type === "math") return result.payload?.latex || result.source || "";
  if (result.preview_type === "diagram") return result.payload?.mermaid || result.source || "";
  return result.source || "";
}

async function copyCurrentResult() {
  if (!state.currentResult) return;
  try {
    await copyToClipboard(getCopyContent(state.currentResult));
    toast("已复制到剪贴板。", { type: "success", duration: 2000 });
  } catch {
    toast("复制失败，请打开源码视图手动选择。", { type: "error" });
  }
}

function exportCurrentResult() {
  const result = state.currentResult;
  if (!result) return;
  if (result.preview_type === "html") {
    downloadText(result.filename || "wishboard-prototype.html", result.source || "", "text/html");
    toast("HTML 原型已导出。", { type: "success", duration: 2200 });
    return;
  }
  if (result.preview_type === "math" || result.preview_type === "markdown") {
    downloadText(result.filename || "wishboard-result.md", result.source || "", "text/markdown");
    toast(`${result.preview_type === "math" ? "Markdown 推导" : "会议纪要"}已导出。`, {
      type: "success",
      duration: 2200,
    });
    return;
  }
  if (result.preview_type === "diagram") {
    exportDiagramSvg();
  }
}

function ensureSvgDocument(svgText) {
  const trimmed = String(svgText || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("<?xml")) return trimmed;
  return `<?xml version="1.0" encoding="UTF-8"?>\n${trimmed}`;
}

function exportDiagramSvg() {
  const svgText = state.previewCtx?.getSvgText?.();
  if (!svgText) {
    toast("图表仍在排版，请稍后再导出。", { type: "warn", duration: 2200 });
    return;
  }
  const filename = (state.currentResult?.filename || "wishboard-diagram.mmd").replace(/\.mmd$/i, ".svg");
  downloadText(filename, ensureSvgDocument(svgText), "image/svg+xml");
  toast("SVG 图表已导出。", { type: "success", duration: 2200 });
}

function exportDiagramPng() {
  const context = state.previewCtx;
  const svgText = context?.getSvgText?.();
  const svgElement = context?.getSvgElement?.();
  if (!svgText || !svgElement) {
    toast("图表仍在排版，请稍后再导出。", { type: "warn", duration: 2200 });
    return;
  }
  const viewBox = svgElement.viewBox?.baseVal;
  const width = Math.max(600, Math.round(viewBox?.width || 1200));
  const height = Math.max(360, Math.round(viewBox?.height || 800));
  const scale = Math.min(2, 2200 / width, 1800 / height);
  const outputWidth = Math.round(width * scale);
  const outputHeight = Math.round(height * scale);
  const blob = new Blob([ensureSvgDocument(svgText)], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.onload = () => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = outputWidth;
      canvas.height = outputHeight;
      const context2d = canvas.getContext("2d");
      context2d.fillStyle = "#fbf8f1";
      context2d.fillRect(0, 0, outputWidth, outputHeight);
      context2d.drawImage(image, 0, 0, outputWidth, outputHeight);
      canvas.toBlob((pngBlob) => {
        if (!pngBlob) {
          toast("PNG 导出失败，请改用 SVG。", { type: "error" });
          return;
        }
        downloadBlob((state.currentResult?.filename || "wishboard-diagram.mmd").replace(/\.mmd$/i, ".png"), pngBlob);
        toast("PNG 图表已导出。", { type: "success", duration: 2200 });
      }, "image/png");
    } catch {
      toast("PNG 导出失败，请改用 SVG。", { type: "error" });
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  image.onerror = () => {
    URL.revokeObjectURL(url);
    toast("PNG 导出失败，请改用 SVG。", { type: "error" });
  };
  image.src = url;
}

function openHtmlInNewWindow() {
  if (!state.currentResult || state.currentResult.preview_type !== "html") return;
  const blob = new Blob([state.currentResult.source || ""], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// -------------------------------------------------------------------- events
function bindEvents() {
  dom.presetList.addEventListener("click", (event) => {
    const card = event.target.closest("[data-preset]");
    if (!card) return;
    loadPreset(card.dataset.preset);
  });

  $$(".tool-button[data-tool]").forEach((button) => {
    button.addEventListener("click", () => {
      if (state.generating) return;
      board.setTool(button.dataset.tool);
    });
  });

  document.addEventListener("wishboard:tool", (event) => {
    syncToolUI(event.detail.tool);
  });

  dom.colorRow.addEventListener("click", (event) => {
    const swatch = event.target.closest(".swatch-button");
    if (!swatch) return;
    const color = swatch.dataset.color;
    if (state.currentTool === "highlighter") board.setHighlighterColor(color);
    else if (state.currentTool === "note") board.setStickyColor(color);
    else board.setColor(color);
  });

  dom.sizeRow.addEventListener("click", (event) => {
    const button = event.target.closest(".size-button");
    if (!button) return;
    board.setSizeLevel(Number(button.dataset.size));
  });

  dom.undoButton.addEventListener("click", () => board.undo());
  dom.redoButton.addEventListener("click", () => board.redo());
  dom.clearButton.addEventListener("click", () => {
    if (state.generating) return;
    if (!state.elementCount) {
      toast("画布已经是空的了。", { type: "info", duration: 1800 });
      return;
    }
    board.clear();
    toast("画布已清空，可以撤销恢复。", { type: "info", duration: 2400 });
  });
  dom.zoomIn.addEventListener("click", () => board.zoomIn());
  dom.zoomOut.addEventListener("click", () => board.zoomOut());
  dom.zoomValue.addEventListener("click", () => board.resetZoom());
  dom.fitButton.addEventListener("click", () => board.fitToContent());

  $$(".wish-button").forEach((button) => {
    button.addEventListener("click", () => runGeneration(button.dataset.action));
  });

  dom.modeSwitch.addEventListener("click", (event) => {
    const button = event.target.closest("[data-mode]");
    if (!button || button.disabled) return;
    switchMode(button.dataset.mode);
  });

  dom.archiveButton.addEventListener("click", openArchive);
  dom.panelHistoryButton.addEventListener("click", openArchive);
  dom.sampleDismiss.addEventListener("click", () => {
    state.sampleDismissed = true;
    dom.sampleNote.hidden = true;
  });

  dom.viewTabs.forEach((tab) => {
    tab.addEventListener("click", () => switchResultView(tab.dataset.view));
  });
  dom.copyButton.addEventListener("click", copyCurrentResult);
  dom.exportButton.addEventListener("click", exportCurrentResult);
  dom.exportPngButton.addEventListener("click", exportDiagramPng);
  dom.externalButton.addEventListener("click", openHtmlInNewWindow);
  dom.saveSnapshotButton.addEventListener("click", saveCurrentSnapshot);

  dom.cancelGenerationButton.addEventListener("click", cancelGeneration);
  dom.retryButton.addEventListener("click", () => {
    if (!state.generating && state.lastAttempt) executeGeneration(state.lastAttempt.action);
  });
  dom.errorSecondaryButton.addEventListener("click", () => {
    resetWorkbench();
  });

  dom.archiveGrid.addEventListener("click", (event) => {
    const button = event.target.closest("[data-snapshot-action]");
    if (!button) return;
    const card = button.closest("[data-snapshot-id]");
    if (!card) return;
    handleArchiveAction(button.dataset.snapshotAction, card.dataset.snapshotId, button);
  });

  $$("[data-close-archive]").forEach((button) => {
    button.addEventListener("click", () => closeDialog(dom.archiveDialog));
  });
  dom.archiveDialog.addEventListener("click", (event) => {
    if (event.target === dom.archiveDialog) closeDialog(dom.archiveDialog);
  });

  dom.confirmCancel.addEventListener("click", () => settleConfirmation(false));
  dom.confirmAccept.addEventListener("click", () => settleConfirmation(true));
  dom.confirmDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    settleConfirmation(false);
  });
  dom.confirmDialog.addEventListener("close", () => {
    if (state.confirmResolver) settleConfirmation(false);
  });

  $$("[data-close-rename]").forEach((button) => {
    button.addEventListener("click", () => closeDialog(dom.renameDialog));
  });
  dom.renameForm.addEventListener("submit", submitRename);
  dom.renameDialog.addEventListener("close", () => {
    if (!dom.renameDialog.open) state.renameTarget = null;
  });

  $$("[data-close-live-help]").forEach((button) => {
    button.addEventListener("click", () => closeDialog(dom.liveHelpDialog));
  });
  dom.liveHelpDialog.addEventListener("click", (event) => {
    if (event.target === dom.liveHelpDialog) closeDialog(dom.liveHelpDialog);
  });

  window.addEventListener("beforeunload", () => {
    state.controller?.abort();
  });
}

// ---------------------------------------------------------------------- boot
async function boot() {
  initializeBoard();
  bindEvents();
  applyRuntimeMode({ mode: "demo" });
  renderPalette("pen");
  syncToolUI("pen");
  resetWorkbench();

  const initial = await Promise.allSettled([
    ensureFonts(),
    loadConfig(),
    loadPresets(),
    refreshSnapshotCount(),
  ]);
  const configResult = initial[1];
  if (configResult.status === "rejected") {
    toast("无法连接 WishBoard 后端。", {
      type: "error",
      hint: "请确认服务已启动，然后刷新页面。",
      duration: 6000,
    });
  }
  window.__WISHBOARD_READY__ = true;
  document.body.classList.add("is-ready");
  document.dispatchEvent(new CustomEvent("wishboard:ready"));
}

boot();
