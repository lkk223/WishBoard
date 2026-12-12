/**
 * WishBoard's dependency-free hand-drawn canvas.
 *
 * Elements live in world coordinates, rendered through a pan/zoom transform.
 * Every user gesture is undoable, the whole board can be exported to PNG, and
 * notes are edited inline without ever leaving the canvas.
 */

const HAND_FONT = '"Caveat", "Segoe Print", "Bradley Hand", "Microsoft YaHei", cursive';
const UI_FONT = '"Manrope", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const ANNOTATION_FONT = '"Caveat", "Segoe Print", "Microsoft YaHei", cursive';
const MIN_ZOOM = 0.22;
const MAX_ZOOM = 3.2;

const clone = (value) => JSON.parse(JSON.stringify(value));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function hashSeed(value) {
  let hash = 2166136261;
  const text = String(value);
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function randomFactory(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function traceSmooth(ctx, points) {
  if (!points || !points.length) return;
  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0][0], points[0][1], 1, 0, Math.PI * 2);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length - 1; i += 1) {
    const current = points[i];
    const next = points[i + 1];
    const midX = (current[0] + next[0]) / 2;
    const midY = (current[1] + next[1]) / 2;
    ctx.quadraticCurveTo(current[0], current[1], midX, midY);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last[0], last[1]);
}

function pointSegmentDistance(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1);
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function elementSeed(element) {
  return hashSeed(element.id || `${element.kind}-${element.x || 0}-${element.y || 0}`);
}

export class SketchBoard {
  constructor({ canvas, container, onState = null }) {
    this.canvas = canvas;
    this.container = container;
    this.ctx = canvas.getContext("2d");
    this.onState = onState;

    this.elements = [];
    this.undoStack = [];
    this.redoStack = [];
    this.maxHistory = 60;

    this.tool = "pen";
    this.color = "#24231f";
    this.highlighterColor = "#f0d35f";
    this.stickyColor = "#fff0b2";
    this.sizeLevel = 1;
    this.penSizes = [2, 3.6, 6.2];
    this.highlighterSizes = [14, 24, 36];

    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;

    this.mode = "idle"; // idle | draw | shape | eraser | pan | pinch | note-pending
    this.activePointer = null;
    this.pointers = new Map();
    this.draftElement = null;
    this.actionStartSnapshot = null;
    this.panStart = null;
    this.pinchStart = null;
    this.suppressDrawingUntilRelease = false;
    this.spaceHeld = false;
    this.hoverWorld = null;
    this._raf = 0;
    this._resizeObserver = null;
    this._noteEditor = null;
    this._noteContext = null;
    this._outsideEditorHandler = null;
    this._lastPointerDown = null;
    this._suppressClick = false;
    this.locked = false;

    this._bindEvents();
    this._observeSize();
    this._resize();
    this._updateCursor();
    this._emitState();
  }

  // ------------------------------------------------------------------ setup
  _bindEvents() {
    this.canvas.addEventListener("pointerdown", (event) => this._onPointerDown(event));
    this.canvas.addEventListener("pointermove", (event) => this._onPointerMove(event));
    this.canvas.addEventListener("pointerup", (event) => this._onPointerUp(event));
    this.canvas.addEventListener("pointercancel", (event) => this._onPointerUp(event, true));
    this.canvas.addEventListener("pointerleave", () => {
      if (this.mode === "idle") {
        this.hoverWorld = null;
        this._scheduleRender();
      }
    });
    this.canvas.addEventListener("dblclick", (event) => this._onDoubleClick(event));
    this.canvas.addEventListener("contextmenu", (event) => event.preventDefault());
    this.container.addEventListener("wheel", (event) => this._onWheel(event), { passive: false });

    window.addEventListener("keydown", (event) => this._onKeyDown(event));
    window.addEventListener("keyup", (event) => this._onKeyUp(event));
    window.addEventListener("blur", () => {
      this.spaceHeld = false;
      this._updateCursor();
    });

    this.canvas.addEventListener(
      "touchstart",
      (event) => {
        if (event.touches.length > 1) event.preventDefault();
      },
      { passive: false },
    );
  }

  _observeSize() {
    this._resizeObserver = new ResizeObserver(() => this._resize());
    this._resizeObserver.observe(this.container);
  }

  _resize() {
    const rect = this.container.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.25);
    this.width = rect.width;
    this.height = rect.height;
    this.canvas.width = Math.round(rect.width * this.dpr);
    this.canvas.height = Math.round(rect.height * this.dpr);
    this.canvas.style.width = `${rect.width}px`;
    this.canvas.style.height = `${rect.height}px`;
    this._render();
  }

  setInteractionLocked(locked) {
    this.locked = !!locked;
    if (this.locked) this._finishNoteEdit(true);
    this._updateCursor();
  }

  commitNoteEditor() {
    this._finishNoteEdit(true);
  }

  setTool(tool) {
    if (this.locked) return;
    if (!["pen", "highlighter", "rect", "ellipse", "arrow", "note", "eraser", "hand"].includes(tool)) return;
    this._finishNoteEdit(true);
    this.tool = tool;
    this._updateCursor();
    this._emitState();
  }

  setColor(color) {
    this.color = color;
    this._emitState();
  }

  setHighlighterColor(color) {
    this.highlighterColor = color;
    this._emitState();
  }

  setStickyColor(color) {
    this.stickyColor = color;
    this._emitState();
  }

  setSizeLevel(level) {
    this.sizeLevel = clamp(Number(level) || 0, 0, 2);
    this._emitState();
  }

  currentWidth() {
    return this.penSizes[this.sizeLevel];
  }

  currentHighlighterWidth() {
    return this.highlighterSizes[this.sizeLevel];
  }

  _updateCursor() {
    if (this.locked) {
      this.canvas.style.cursor = "not-allowed";
      return;
    }
    let cursor = "crosshair";
    if (this.spaceHeld || this.tool === "hand") cursor = this.mode === "pan" ? "grabbing" : "grab";
    else if (this.tool === "eraser") cursor = "cell";
    else if (this.tool === "note") cursor = "copy";
    this.canvas.style.cursor = cursor;
  }

  // ------------------------------------------------------------- transform
  screenToWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    return {
      x: (x - this.panX) / this.zoom,
      y: (y - this.panY) / this.zoom,
      screenX: x,
      screenY: y,
    };
  }

  worldToScreen(x, y) {
    return { x: x * this.zoom + this.panX, y: y * this.zoom + this.panY };
  }

  zoomAt(factor, screenX = this.width / 2, screenY = this.height / 2) {
    const next = clamp(this.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    if (next === this.zoom) return;
    const beforeX = (screenX - this.panX) / this.zoom;
    const beforeY = (screenY - this.panY) / this.zoom;
    this.zoom = next;
    this.panX = screenX - beforeX * this.zoom;
    this.panY = screenY - beforeY * this.zoom;
    this._scheduleRender();
    this._emitState();
  }

  zoomIn() {
    this.zoomAt(1.18);
  }

  zoomOut() {
    this.zoomAt(1 / 1.18);
  }

  resetZoom() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this._scheduleRender();
    this._emitState();
  }

  fitToContent(options = {}) {
    const bounds = this.getContentBounds();
    if (!bounds) {
      this.resetZoom();
      return;
    }
    const compact = this.width < 620;
    const padding = {
      // The vertical tool rail stays visible on narrow canvases, so keep enough
      // room on the left for both the toolbar and the artwork.
      left: compact ? 58 : 82,
      right: compact ? 24 : 40,
      top: compact ? 26 : 34,
      bottom: compact ? 92 : 54,
      ...(options.padding || {}),
    };
    const availableW = Math.max(160, this.width - padding.left - padding.right);
    const availableH = Math.max(140, this.height - padding.top - padding.bottom);
    const boxW = Math.max(140, bounds.maxX - bounds.minX);
    const boxH = Math.max(100, bounds.maxY - bounds.minY);
    const zoom = clamp(Math.min(availableW / boxW, availableH / boxH), MIN_ZOOM, 1.5);
    this.zoom = zoom;
    this.panX = padding.left + (availableW - boxW * zoom) / 2 - bounds.minX * zoom;
    this.panY = padding.top + (availableH - boxH * zoom) / 2 - bounds.minY * zoom;
    this._scheduleRender();
    this._emitState();
  }

  focusBounds(bounds, padding = 50) {
    if (!bounds) return;
    const zoom = clamp(
      Math.min((this.width - padding * 2) / Math.max(60, bounds.w), (this.height - padding * 2) / Math.max(60, bounds.h)),
      MIN_ZOOM,
      1.2,
    );
    this.zoom = zoom;
    this.panX = this.width / 2 - (bounds.x + bounds.w / 2) * zoom;
    this.panY = this.height / 2 - (bounds.y + bounds.h / 2) * zoom;
    this._render();
    this._emitState();
  }

  // ---------------------------------------------------------------- history
  _snapshot() {
    return JSON.stringify(this.elements);
  }

  _restoreSnapshot(snapshot) {
    try {
      this.elements = JSON.parse(snapshot);
    } catch {
      this.elements = [];
    }
    this._render();
    this._emitState();
  }

  _pushUndo(beforeSnapshot) {
    if (!beforeSnapshot) return;
    if (beforeSnapshot === this._snapshot()) return;
    this.undoStack.push(beforeSnapshot);
    if (this.undoStack.length > this.maxHistory) this.undoStack.shift();
    this.redoStack = [];
    this._emitState();
  }

  undo() {
    this._finishNoteEdit(true);
    if (!this.undoStack.length) return false;
    this.redoStack.push(this._snapshot());
    this._restoreSnapshot(this.undoStack.pop());
    return true;
  }

  redo() {
    this._finishNoteEdit(true);
    if (!this.redoStack.length) return false;
    this.undoStack.push(this._snapshot());
    this._restoreSnapshot(this.redoStack.pop());
    return true;
  }

  clear(options = {}) {
    this._finishNoteEdit(true);
    const before = this._snapshot();
    this.elements = [];
    this.hoverWorld = null;
    this._render();
    if (options.history !== false) this._pushUndo(before);
    this._emitState();
  }

  loadElements(elements, options = {}) {
    this._finishNoteEdit(true);
    const before = this._snapshot();
    this.elements = clone(Array.isArray(elements) ? elements : []);
    if (options.history !== false) this._pushUndo(before);
    this.undoStack = options.history === false ? [] : this.undoStack;
    this.redoStack = [];
    this._render();
    if (options.view && Number.isFinite(options.view.zoom)) {
      this.zoom = clamp(Number(options.view.zoom) || 1, MIN_ZOOM, MAX_ZOOM);
      this.panX = Number(options.view.panX) || 0;
      this.panY = Number(options.view.panY) || 0;
      this._render();
    } else if (options.fit !== false) {
      requestAnimationFrame(() => this.fitToContent());
    }
    this._emitState();
  }

  serialize() {
    return {
      version: 1,
      elements: clone(this.elements),
      view: {
        zoom: Math.round(this.zoom * 1000) / 1000,
        panX: Math.round(this.panX * 10) / 10,
        panY: Math.round(this.panY * 10) / 10,
      },
    };
  }

  // --------------------------------------------------------------- drawing
  _onPointerDown(event) {
    if (this.locked) return;
    this._suppressClick = false;
    if (event.pointerType !== "mouse") {
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.pointers.size === 2) {
        this._beginPinch();
        return;
      }
    }

    this.canvas.setPointerCapture?.(event.pointerId);
    this.activePointer = event.pointerId;
    const point = this.screenToWorld(event.clientX, event.clientY);
    this._lastPointerDown = point;
    const wantsPan = event.button === 1 || this.spaceHeld || this.tool === "hand";

    if (wantsPan) {
      event.preventDefault();
      this.mode = "pan";
      this.panStart = {
        x: event.clientX,
        y: event.clientY,
        panX: this.panX,
        panY: this.panY,
      };
      this._updateCursor();
      return;
    }

    if (this.suppressDrawingUntilRelease) return;
    if (event.button !== 0 && event.pointerType === "mouse") return;

    if (this.tool === "note") {
      const existing = this._findNoteAt(point.x, point.y);
      if (existing) {
        event.preventDefault();
        this._openNoteEditor(existing, this._snapshot());
        this.mode = "idle";
        return;
      }
      this.actionStartSnapshot = this._snapshot();
      this.mode = "note-pending";
      event.preventDefault();
      return;
    }

    if (this.tool === "eraser") {
      this.actionStartSnapshot = this._snapshot();
      this.mode = "eraser";
      this.hoverWorld = point;
      this._eraseAt(point.x, point.y);
      return;
    }

    if (["pen", "highlighter", "rect", "ellipse", "arrow"].includes(this.tool)) {
      this.actionStartSnapshot = this._snapshot();
      this.mode = this.tool === "pen" || this.tool === "highlighter" ? "draw" : "shape";
      this._startElement(point.x, point.y);
      event.preventDefault();
    }
  }

  _onPointerMove(event) {
    if (event.pointerType !== "mouse" && this.pointers.has(event.pointerId)) {
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.mode === "pinch") {
        this._updatePinch();
        return;
      }
    }

    const point = this.screenToWorld(event.clientX, event.clientY);
    if (this.tool === "eraser") {
      this.hoverWorld = point;
      this._scheduleRender();
    }

    if (this.mode === "pan" && this.panStart) {
      this.panX = this.panStart.panX + (event.clientX - this.panStart.x);
      this.panY = this.panStart.panY + (event.clientY - this.panStart.y);
      this._scheduleRender();
      return;
    }

    if (this.activePointer !== event.pointerId) return;

    if (this.mode === "draw" && this.draftElement) {
      const events = event.getCoalescedEvents ? event.getCoalescedEvents() : [event];
      const points = events.length ? events : [event];
      for (const sample of points) {
        const p = this.screenToWorld(sample.clientX, sample.clientY);
        const last = this.draftElement.points[this.draftElement.points.length - 1];
        if (!last || Math.hypot(p.x - last[0], p.y - last[1]) > 0.8 / this.zoom) {
          this.draftElement.points.push([p.x, p.y]);
        }
      }
      this._scheduleRender();
      return;
    }

    if (this.mode === "shape" && this.draftElement) {
      let x = point.x;
      let y = point.y;
      if (event.shiftKey) {
        const startX = this.draftElement.startX;
        const startY = this.draftElement.startY;
        if (this.tool === "rect" || this.tool === "ellipse") {
          const size = Math.max(Math.abs(x - startX), Math.abs(y - startY));
          x = startX + Math.sign(x - startX || 1) * size;
          y = startY + Math.sign(y - startY || 1) * size;
        } else {
          const angle = Math.atan2(y - startY, x - startX);
          const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
          const length = Math.hypot(x - startX, y - startY);
          x = startX + Math.cos(snapped) * length;
          y = startY + Math.sin(snapped) * length;
        }
      }
      this._updateShape(x, y);
      this._scheduleRender();
      return;
    }

    if (this.mode === "eraser") {
      this._eraseAt(point.x, point.y);
      return;
    }
  }

  _onPointerUp(event, cancelled = false) {
    if (event.pointerType !== "mouse") {
      this.pointers.delete(event.pointerId);
      if (this.mode === "pinch") {
        if (this.pointers.size < 2) {
          this.mode = "idle";
          this.suppressDrawingUntilRelease = this.pointers.size > 0;
          this.pinchStart = null;
          this.activePointer = null;
          this._lastPointerDown = null;
          if (this.pointers.size === 0) this.suppressDrawingUntilRelease = false;
          this._updateCursor();
          this._scheduleRender();
        }
        return;
      }
      if (this.suppressDrawingUntilRelease) {
        if (this.pointers.size === 0) {
          this.suppressDrawingUntilRelease = false;
          this.mode = "idle";
          this.activePointer = null;
          this._lastPointerDown = null;
        }
        this._updateCursor();
        return;
      }
    }

    if (this.activePointer !== event.pointerId && this.mode !== "pinch") return;
    this.canvas.releasePointerCapture?.(event.pointerId);

    if (this.mode === "pan") {
      this.mode = "idle";
      this.panStart = null;
      this._emitState();
    } else if (this.mode === "draw" || this.mode === "shape") {
      str: {
        if (!this.draftElement) break str;
        const start = this._lastPointerDown;
        const point = this.screenToWorld(event.clientX, event.clientY);
        const moved = start ? Math.hypot(point.x - start.x, point.y - start.y) : 0;
        if (this.mode === "shape" && moved < 4 / this.zoom) {
          this.elements.pop();
        } else if (this.mode === "draw" && this.draftElement.points.length < 2) {
          const first = this.draftElement.points[0] || [point.x, point.y];
          this.draftElement.points.push([first[0] + 0.2, first[1] + 0.2]);
        }
      }
      this._finishGesture();
    } else if (this.mode === "eraser") {
      this._finishGesture();
      this.hoverWorld = this.screenToWorld(event.clientX, event.clientY);
    } else if (this.mode === "note-pending") {
      if (!cancelled && !this.suppressDrawingUntilRelease && this._lastPointerDown) {
        const point = this._lastPointerDown;
        const note = {
          id: `note_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          kind: "note",
          x: point.x,
          y: point.y,
          w: 230,
          h: 158,
          color: this.stickyColor,
          colorText: "#33302a",
          text: "",
          fontSize: 22,
          rotation: (Math.random() - 0.5) * 2.4,
          shadow: true,
        };
        this.elements.push(note);
        this.mode = "idle";
        this._render();
        this._emitState();
        this._openNoteEditor(note, this.actionStartSnapshot);
        this.actionStartSnapshot = null;
      } else {
        this.mode = "idle";
        this.actionStartSnapshot = null;
      }
    }

    if (!this.pointers.size) this.suppressDrawingUntilRelease = false;
    this.activePointer = null;
    this._lastPointerDown = null;
    this._updateCursor();
    this._scheduleRender();
  }

  _finishGesture() {
    const before = this.actionStartSnapshot;
    this.draftElement = null;
    this.actionStartSnapshot = null;
    this.mode = "idle";
    this._pushUndo(before);
    this._render();
    this._emitState();
  }

  _beginPinch() {
    if (this.draftElement) {
      const index = this.elements.indexOf(this.draftElement);
      if (index >= 0) this.elements.splice(index, 1);
      this.draftElement = null;
    }
    if (this.activePointer !== null) {
      try {
        this.canvas.releasePointerCapture?.(this.activePointer);
      } catch {
        /* pointer may already be gone */
      }
    }
    this.activePointer = null;
    this.draftElement = null;
    this.actionStartSnapshot = null;
    this._finishNoteEdit(true);
    const points = [...this.pointers.values()];
    if (points.length < 2) return;
    const distance = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
    const mid = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
    const rect = this.canvas.getBoundingClientRect();
    this.pinchStart = {
      distance: Math.max(distance, 1),
      zoom: this.zoom,
      panX: this.panX,
      panY: this.panY,
      midX: mid.x - rect.left,
      midY: mid.y - rect.top,
      worldX: (mid.x - rect.left - this.panX) / this.zoom,
      worldY: (mid.y - rect.top - this.panY) / this.zoom,
    };
    this.mode = "pinch";
    this.suppressDrawingUntilRelease = true;
    this._updateCursor();
  }

  _updatePinch() {
    if (!this.pinchStart) return;
    const points = [...this.pointers.values()];
    if (points.length < 2) return;
    const union = this.canvas.getBoundingClientRect();
    const distance = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
    const mid = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
    const zoom = clamp((this.pinchStart.zoom * distance) / this.pinchStart.distance, MIN_ZOOM, MAX_ZOOM);
    this.zoom = zoom;
    this.panX = mid.x - union.left - this.pinchStart.worldX * zoom;
    this.panY = mid.y - union.top - this.pinchStart.worldY * zoom;
    this._scheduleRender();
    this._emitState();
  }

  _onWheel(event) {
    if (this.locked) return;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * 0.0024);
      this.zoomAt(factor, event.clientX - rect.left, event.clientY - rect.top);
      return;
    }
    event.preventDefault();
    this.panX -= event.deltaX;
    this.panY -= event.deltaY;
    this._scheduleRender();
    this._emitState();
  }

  _onDoubleClick(event) {
    if (this.locked) return;
    if (this.tool !== "hand" && this.tool !== "note") return;
    const point = this.screenToWorld(event.clientX, event.clientY);
    const note = this._findNoteAt(point.x, point.y);
    if (note) {
      event.preventDefault();
      this._openNoteEditor(note, this._snapshot());
    }
  }

  _onKeyDown(event) {
    if (this.locked) return;
    if (document.querySelector("dialog[open]")) return;
    const target = event.target;
    const isTyping =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target?.isContentEditable;
    if (isTyping) return;

    if (event.code === "Space" && !this.spaceHeld) {
      this.spaceHeld = true;
      this._updateCursor();
      event.preventDefault();
    }
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === "z") {
      event.preventDefault();
      if (event.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && key === "y") {
      event.preventDefault();
      this.redo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const shortcuts = {
      p: "pen",
      h: "highlighter",
      r: "rect",
      o: "ellipse",
      a: "arrow",
      n: "note",
      e: "eraser",
      v: "hand",
    };
    if (shortcuts[key]) {
      this.setTool(shortcuts[key]);
      document.dispatchEvent(new CustomEvent("wishboard:tool", { detail: { tool: shortcuts[key] } }));
    }
  }

  _onKeyUp(event) {
    if (event.code === "Space") {
      this.spaceHeld = false;
      this._updateCursor();
    }
  }

  // ---------------------------------------------------------------- elements
  _startElement(x, y) {
    if (this.tool === "pen" || this.tool === "highlighter") {
      const isHighlight = this.tool === "highlighter";
      this.draftElement = {
        id: `ink_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        kind: "stroke",
        tool: this.tool,
        points: [[x, y]],
        color: isHighlight ? this.highlighterColor : this.color,
        width: isHighlight ? this.currentHighlighterWidth() : this.currentWidth(),
        opacity: isHighlight ? 0.4 : 1,
        dash: null,
      };
    } else {
      this.draftElement = {
        id: `shape_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        kind: "shape",
        shape: this.tool,
        startX: x,
        startY: y,
        x,
        y,
        w: 0,
        h: 0,
        x2: x,
        y2: y,
        color: this.color,
        width: this.currentWidth(),
      };
    }
    this.elements.push(this.draftElement);
    this._scheduleRender();
  }

  _updateShape(x, y) {
    const element = this.draftElement;
    if (!element) return;
    element.x2 = x;
    element.y2 = y;
    element.x = Math.min(element.startX, x);
    element.y = Math.min(element.startY, y);
    element.w = Math.abs(x - element.startX);
    element.h = Math.abs(y - element.startY);
  }

  _findNoteAt(x, y) {
    for (let i = this.elements.length - 1; i >= 0; i -= 1) {
      const element = this.elements[i];
      if (element.kind !== "note") continue;
      const centerX = element.x + element.w / 2;
      const centerY = element.y + element.h / 2;
      const angle = (-(element.rotation || 0) * Math.PI) / 180;
      const dx = x - centerX;
      const dy = y - centerY;
      const rx = dx * Math.cos(angle) - dy * Math.sin(angle);
      const ry = dx * Math.sin(angle) + dy * Math.cos(angle);
      if (Math.abs(rx) <= element.w / 2 && Math.abs(ry) <= element.h / 2) return element;
    }
    return null;
  }

  _eraseAt(x, y) {
    const radius = 16 / this.zoom;
    let changed = false;
    for (let i = this.elements.length - 1; i >= 0; i -= 1) {
      if (this._hitTest(this.elements[i], x, y, radius)) {
        this.elements.splice(i, 1);
        changed = true;
      }
    }
    if (changed) {
      this._render();
      this._emitState();
    }
  }

  _elementDistance(element, x, y) {
    if (element.kind === "stroke") {
      let min = Infinity;
      const points = element.points || [];
      if (points.length === 1) return Math.hypot(x - points[0][0], y - points[0][1]);
      for (let i = 1; i < points.length; i += 1) {
        const distance = pointSegmentDistance(
          x,
          y,
          points[i - 1][0],
          points[i - 1][1],
          points[i][0],
          points[i][1],
        );
        if (distance < min) min = distance;
      }
      return min;
    }
    if (element.kind === "shape") {
      if (element.shape === "arrow") {
        return pointSegmentDistance(x, y, element.startX, element.startY, element.x2, element.y2);
      }
      const edges = [
        [element.x, element.y, element.x + element.w, element.y],
        [element.x + element.w, element.y, element.x + element.w, element.y + element.h],
        [element.x + element.w, element.y + element.h, element.x, element.y + element.h],
        [element.x, element.y + element.h, element.x, element.y],
      ];
      let min = Infinity;
      for (const [x1, y1, x2, y2] of edges) {
        min = Math.min(min, pointSegmentDistance(x, y, x1, y1, x2, y2));
      }
      return min;
    }
    const bounds = this._elementBounds(element);
    if (!bounds) return Infinity;
    const inside = x >= bounds.minX && x <= bounds.maxX && y >= bounds.minY && y <= bounds.maxY;
    if (inside) return 0;
    return Math.hypot(x - (bounds.minX + bounds.maxX) / 2, y - (bounds.minY + bounds.maxY) / 2);
  }

  _hitTest(element, x, y, radius) {
    if (element.kind === "note" || element.kind === "text") {
      const bounds = this._elementBounds(element);
      return !!bounds && x >= bounds.minX - radius && x <= bounds.maxX + radius && y >= bounds.minY - radius && y <= bounds.maxY + radius;
    }
    return this._elementDistance(element, x, y) <= radius + (element.kind === "stroke" ? element.width / 2 : element.width || 2);
  }

  // ---------------------------------------------------------------- rendering
  _scheduleRender() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this._render();
    });
  }

  _render() {
    const ctx = this.ctx;
    if (!ctx || !this.width || !this.height) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    this._drawGrid(ctx);
    ctx.save();
    ctx.translate(this.panX, this.panY);
    ctx.scale(this.zoom, this.zoom);
    for (const element of this.elements) {
      this._drawElement(ctx, element);
    }
    if (this.mode === "eraser" && this.hoverWorld) {
      ctx.save();
      ctx.strokeStyle = "rgba(205, 84, 74, 0.6)";
      ctx.fillStyle = "rgba(205, 84, 74, 0.08)";
      ctx.lineWidth = 1.2 / this.zoom;
      ctx.beginPath();
      ctx.arc(this.hoverWorld.x, this.hoverWorld.y, 16 / this.zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  _drawGrid(ctx) {
    let step = 28 * this.zoom;
    if (step < 14) step *= 2;
    if (step < 14) step *= 2;
    const offsetX = ((this.panX % step) + step) % step;
    const offsetY = ((this.panY % step) + step) % step;
    ctx.save();
    ctx.fillStyle = "rgba(52, 47, 39, 0.14)";
    const radius = this.zoom < 0.55 ? 0.75 : 1.05;
    for (let x = offsetX; x < this.width; x += step) {
      for (let y = offsetY; y < this.height; y += step) {
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Slightly stronger crosshair dots at a sparse rhythm.
    ctx.fillStyle = "rgba(52, 47, 39, 0.2)";
    const majorStep = step * 4;
    const majorX = ((this.panX % majorStep) + majorStep) % majorStep;
    const majorY = ((this.panY % majorStep) + majorStep) % majorStep;
    for (let x = majorX; x < this.width; x += majorStep) {
      for (let y = majorY; y < this.height; y += majorStep) {
        ctx.beginPath();
        ctx.arc(x, y, radius + 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawElement(ctx, element) {
    if (!element) return;
    if (element.kind === "stroke") return this._drawStroke(ctx, element);
    if (element.kind === "shape") return this._drawShape(ctx, element);
    if (element.kind === "text") return this._drawText(ctx, element);
    if (element.kind === "note") return this._drawNote(ctx, element);
  }

  _strokeStyle(ctx, element) {
    ctx.strokeStyle = element.color || "#24231f";
    ctx.lineWidth = Math.max(0.8, element.width || 2);
    ctx.globalAlpha = element.opacity ?? 1;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (element.dash) ctx.setLineDash(element.dash);
    else ctx.setLineDash([]);
  }

  _drawStroke(ctx, element) {
    const points = element.points || [];
    if (!points.length) return;
    ctx.save();
    this._strokeStyle(ctx, element);
    if (points.length === 1) {
      ctx.fillStyle = element.color || "#24231f";
      ctx.beginPath();
      ctx.arc(points[0][0], points[0][1], Math.max(0.9, (element.width || 2) / 2), 0, Math.PI * 2);
      ctx.fill();
    } else {
      traceSmooth(ctx, points);
      ctx.stroke();
    }
    ctx.restore();
  }

  _roughRect(ctx, x, y, w, h, seed) {
    const random = randomFactory(seed);
    const wobble = Math.min(1.4, 3.2 / this.zoom);
    const steps = 8;
    const segments = [
      [x, y, x + w, y],
      [x + w, y, x + w, y + h],
      [x + w, y + h, x, y + h],
      [x, y + h, x, y],
    ];
    ctx.beginPath();
    for (let s = 0; s < segments.length; s += 1) {
      const [x1, y1, x2, y2] = segments[s];
      for (let i = 0; i <= steps; i += 1) {
        if (s > 0 && i === 0) continue;
        const t = i / steps;
        const px = x1 + (x2 - x1) * t + (s % 2 === 0 ? 0 : (random() - 0.5) * wobble);
        const py = y1 + (y2 - y1) * t + (s % 2 === 0 ? (random() - 0.5) * wobble : 0);
        if (s === 0 && i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
    }
    ctx.closePath();
  }

  _roughEllipse(ctx, cx, cy, rx, ry, seed) {
    const random = randomFactory(seed);
    const steps = 44;
    const wobble = Math.min(1.2, 2.4 / this.zoom);
    ctx.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const angle = (i / steps) * Math.PI * 2;
      const radiusX = rx + (random() - 0.5) * wobble;
      const radiusY = ry + (random() - 0.5) * wobble;
      const x = cx + Math.cos(angle) * radiusX;
      const y = cy + Math.sin(angle) * radiusY;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  _drawShape(ctx, element) {
    const seed = elementSeed(element);
    ctx.save();
    ctx.strokeStyle = element.color || "#24231f";
    ctx.lineWidth = Math.max(0.8, element.width || 2);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (element.shape === "rect") {
      this._roughRect(ctx, element.x, element.y, Math.max(element.w, 1), Math.max(element.h, 1), seed);
      ctx.stroke();
    } else if (element.shape === "ellipse") {
      this._roughEllipse(
        ctx,
        element.x + element.w / 2,
        element.y + element.h / 2,
        Math.max(1, element.w / 2),
        Math.max(1, element.h / 2),
        seed,
      );
      ctx.stroke();
    } else if (element.shape === "arrow") {
      const x1 = element.startX;
      const y1 = element.startY;
      const x2 = element.x2;
      const y2 = element.y2;
      const random = randomFactory(seed);
      const midX = (x1 + x2) / 2 + (random() - 0.5) * 2;
      const midY = (y1 + y2) / 2 + (random() - 0.5) * 2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(midX, midY, x2, y2);
      ctx.stroke();
      const angle = Math.atan2(y2 - midY, x2 - midX);
      const head = clamp(10 + (element.width || 2) * 2.2, 12, 22) / Math.max(0.7, Math.min(1.4, this.zoom));
      const spread = 0.5;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - Math.cos(angle - spread) * head, y2 - Math.sin(angle - spread) * head);
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - Math.cos(angle + spread) * head, y2 - Math.sin(angle + spread) * head);
      ctx.stroke();
    }
    ctx.restore();
  }

  _fontStack(element) {
    if (element.font === "sans") return UI_FONT;
    if (element.font === "annotation") return ANNOTATION_FONT;
    return HAND_FONT;
  }

  _drawText(ctx, element) {
    const lines = String(element.text || "").split("\n");
    const fontSize = element.fontSize || 22;
    const lineHeight = fontSize * (element.lineHeight || 1.08);
    ctx.save();
    ctx.translate(element.x, element.y);
    if (element.rotation) ctx.rotate((element.rotation * Math.PI) / 180);
    ctx.font = `${element.weight || 500} ${fontSize}px ${this._fontStack(element)}`;
    ctx.fillStyle = element.color || "#24231f";
    ctx.globalAlpha = element.opacity ?? 1;
    ctx.textBaseline = "top";
    lines.forEach((line, index) => {
      ctx.fillText(line, 0, index * lineHeight);
    });
    ctx.restore();
  }

  _wrapLines(ctx, text, maxWidth) {
    const source = String(text || "").split("\n");
    const lines = [];
    for (const paragraph of source) {
      if (!paragraph.trim()) {
        lines.push("");
        continue;
      }
      const words = paragraph.split(/(\s+)/).filter(Boolean);
      let line = "";
      for (const word of words) {
        const candidate = line + word;
        if (ctx.measureText(candidate).width > maxWidth && line.trim()) {
          lines.push(line.trimEnd());
          line = word.trimStart();
        } else {
          line = candidate;
        }
      }
      if (line || !lines.length) lines.push(line.trimEnd());
    }
    return lines;
  }

  _drawNote(ctx, element) {
    const cx = element.x + element.w / 2;
    const cy = element.y + element.h / 2;
    const radius = 11;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(((element.rotation || 0) * Math.PI) / 180);
    const x = -element.w / 2;
    const y = -element.h / 2;

    ctx.shadowColor = "rgba(41, 35, 24, 0.14)";
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    roundRectPath(ctx, x, y, element.w, element.h, radius);
    ctx.fillStyle = element.color || "#fff0b2";
    ctx.fill();
    ctx.shadowColor = "transparent";

    const gradient = ctx.createLinearGradient(x, y, x + element.w, y + element.h);
    gradient.addColorStop(0, "rgba(255,255,255,0.28)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fill();

    ctx.save();
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x + 4, y + 4, element.w - 8, 10);
    ctx.restore();

    ctx.save();
    ctx.translate(0, y + 2);
    ctx.rotate(-0.035);
    ctx.fillStyle = "rgba(236, 224, 191, 0.72)";
    ctx.fillRect(-38, -10, 76, 20);
    ctx.restore();

    const fontSize = element.fontSize || 22;
    const paddingX = 18;
    const paddingY = 31;
    ctx.font = `500 ${fontSize}px ${HAND_FONT}`;
    ctx.fillStyle = element.colorText || "#33302a";
    ctx.textBaseline = "top";
    const lines = this._wrapLines(ctx, element.text || "", element.w - paddingX * 2);
    const lineHeight = fontSize * 1.08;
    const maxLines = Math.max(1, Math.floor((element.h - paddingY - 10) / lineHeight));
    lines.slice(0, maxLines).forEach((line, index) => {
      ctx.fillText(line, x + paddingX, y + paddingY + index * lineHeight);
    });
    ctx.restore();
  }

  // ------------------------------------------------------------ note editor
  _openNoteEditor(note, beforeSnapshot) {
    this._finishNoteEdit(true);
    this._noteContext = {
      note,
      beforeSnapshot,
      originalText: note.text || "",
      newNote: !("originalText" in note),
      cancelled: false,
    };
    const editor = document.createElement("div");
    editor.className = "note-editor";
    editor.innerHTML = `
      <div class="note-editor-head">
        <span>STICKY NOTE</span>
        <button type="button" class="note-editor-close" aria-label="完成编辑">×</button>
      </div>
      <textarea maxlength="280" spellcheck="false" placeholder="写下一张会议便签…"></textarea>
      <div class="note-editor-foot">
        <button type="button" class="note-delete">删除</button>
        <span>⌘ / Ctrl + Enter 完成</span>
      </div>
    `;
    const textarea = editor.querySelector("textarea");
    textarea.value = note.text || "";
    const screen = this.worldToScreen(note.x, note.y);
    const width = 300;
    const left = clamp(screen.x, 14, Math.max(14, this.width - width - 14));
    const top = clamp(screen.y, 14, Math.max(14, this.height - 220));
    editor.style.left = `${left}px`;
    editor.style.top = `${top}px`;
    editor.style.width = `${width}px`;
    this.container.appendChild(editor);
    this._noteEditor = editor;

    const finishButton = editor.querySelector(".note-editor-close");
    const deleteButton = editor.querySelector(".note-delete");

    textarea.addEventListener("input", () => {
      note.text = textarea.value;
      this._scheduleRender();
    });
    textarea.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        this._closeNoteEditor();
      } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        this._finishNoteEdit(true);
      }
    });
    finishButton.addEventListener("click", () => this._finishNoteEdit(true));
    deleteButton.addEventListener("click", () => {
      const index = this.elements.indexOf(note);
      if (index >= 0) this.elements.splice(index, 1);
      this._closeNoteEditor(false);
      this._pushUndo(beforeSnapshot);
      this._render();
      this._emitState();
    });

    this._outsideEditorHandler = (event) => {
      if (this._noteEditor && !this._noteEditor.contains(event.target)) {
        this._finishNoteEdit(true);
      }
    };
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      document.addEventListener("pointerdown", this._outsideEditorHandler, true);
    });
  }

  _closeNoteEditor(cancel = false) {
    if (!this._noteEditor) return;
    document.removeEventListener("pointerdown", this._outsideEditorHandler, true);
    this._noteEditor.remove();
    this._noteEditor = null;
    if (cancel && this._noteContext) {
      const { beforeSnapshot } = this._noteContext;
      if (beforeSnapshot) this._restoreSnapshot(beforeSnapshot);
    }
    this._noteContext = null;
    this._render();
    this._emitState();
  }

  _finishNoteEdit(save = true) {
    if (!this._noteEditor || !this._noteContext) return;
    const { note, beforeSnapshot } = this._noteContext;
    if (save) {
      note.text = (note.text || "").trimEnd();
      if (!note.text.trim()) {
        const index = this.elements.indexOf(note);
        if (index >= 0) this.elements.splice(index, 1);
      }
      this._closeNoteEditor(false);
      this._pushUndo(beforeSnapshot);
    } else {
      this._closeNoteEditor(true);
    }
    this._render();
    this._emitState();
  }

  // ------------------------------------------------------------------ bounds
  _textBounds(element) {
    const ctx = this.ctx;
    const fontSize = element.fontSize || 22;
    ctx.save();
    ctx.font = `${element.weight || 500} ${fontSize}px ${this._fontStack(element)}`;
    const lines = String(element.text || "").split("\n");
    const width = Math.max(1, ...lines.map((line) => ctx.measureText(line).width));
    ctx.restore();
    const height = Math.max(1, lines.length * fontSize * (element.lineHeight || 1.08));
    if (element.kind === "note") {
      return { minX: element.x, minY: element.y, maxX: element.x + element.w, maxY: element.y + element.h };
    }
    const angle = ((element.rotation || 0) * Math.PI) / 180;
    const corners = [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
    ].map(([x, y]) => ({
      x: element.x + x * Math.cos(angle) - y * Math.sin(angle),
      y: element.y + x * Math.sin(angle) + y * Math.cos(angle),
    }));
    return {
      minX: Math.min(...corners.map((point) => point.x)),
      minY: Math.min(...corners.map((point) => point.y)),
      maxX: Math.max(...corners.map((point) => point.x)),
      maxY: Math.max(...corners.map((point) => point.y)),
    };
  }

  _elementBounds(element) {
    if (!element) return null;
    if (element.kind === "note") {
      const pad = 8;
      return {
        minX: element.x - pad,
        minY: element.y - pad,
        maxX: element.x + element.w + pad,
        maxY: element.y + element.h + pad,
      };
    }
    if (element.kind === "text") return this._textBounds(element);
    if (element.kind === "shape") {
      const pad = (element.width || 2) + 2;
      const minX = Math.min(element.startX ?? element.x, element.x);
      const minY = Math.min(element.startY ?? element.y, element.y);
      const maxX = Math.max(element.startX ?? element.x + element.w, element.x + element.w);
      const maxY = Math.max(element.startY ?? element.y + element.h, element.y + element.h);
      return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
    }
    if (element.kind === "stroke") {
      const points = element.points || [];
      if (!points.length) return null;
      const pad = (element.width || 2) / 2 + 2;
      return {
        minX: Math.min(...points.map((p) => p[0])) - pad,
        minY: Math.min(...points.map((p) => p[1])) - pad,
        maxX: Math.max(...points.map((p) => p[0])) + pad,
        maxY: Math.max(...points.map((p) => p[1])) + pad,
      };
    }
    return null;
  }

  getContentBounds() {
    if (!this.elements.length) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const element of this.elements) {
      const bounds = this._elementBounds(element);
      if (!bounds) continue;
      minX = Math.min(minX, bounds.minX);
      minY = Math.min(minY, bounds.minY);
      maxX = Math.max(maxX, bounds.maxX);
      maxY = Math.max(maxY, bounds.maxY);
    }
    if (!Number.isFinite(minX)) return null;
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
  }

  // ------------------------------------------------------------------ export
  exportImage({ maxWidth = 1400, maxHeight = 1400, padding = 48, format = "image/png", quality = 0.92 } = {}) {
    const bounds = this.getContentBounds() || { minX: 0, minY: 0, maxX: 1000, maxY: 650, w: 1000, h: 650 };
    const worldWidth = Math.max(240, bounds.w + padding * 2);
    const worldHeight = Math.max(160, bounds.h + padding * 2);
    const scale = Math.min(maxWidth / worldWidth, maxHeight / worldHeight, 2.2);
    const outputWidth = Math.max(1, Math.round(worldWidth * scale));
    const outputHeight = Math.max(1, Math.round(worldHeight * scale));
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = outputWidth;
    exportCanvas.height = outputHeight;
    const ctx = exportCanvas.getContext("2d");
    ctx.fillStyle = "#fffdf7";
    ctx.fillRect(0, 0, outputWidth, outputHeight);
    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(padding - bounds.minX, padding - bounds.minY);
    for (const element of this.elements) {
      this._drawElement(ctx, element);
    }
    ctx.restore();
    return exportCanvas.toDataURL(format, quality);
  }

  toBoardPayload({ presetId = null, title = null } = {}) {
    const serialized = this.serialize();
    return {
      elements: serialized.elements,
      view: serialized.view,
      preset_id: presetId,
      title,
    };
  }

  // ------------------------------------------------------------------ state
  _emitState() {
    this.onState?.({
      elementCount: this.elements.length,
      undoCount: this.undoStack.length,
      redoCount: this.redoStack.length,
      zoom: this.zoom,
      tool: this.tool,
    });
  }

  destroy() {
    this._finishNoteEdit(false);
    this._resizeObserver?.disconnect();
    if (this._raf) cancelAnimationFrame(this._raf);
  }
}
