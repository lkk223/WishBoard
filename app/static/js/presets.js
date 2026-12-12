/**
 * Hand-built stroke data for WishBoard's four demo boards.
 *
 * Every mark below is a normal board element (not an image), so a visitor can
 * erase it, add to it, or restore it from the SQLite snapshot archive.
 */

const INK = "#24231f";
const MUTED = "#726d63";
const BLUE = "#3e59c9";
const GREEN = "#23785c";
const ORANGE = "#b86725";
const ROSE = "#b84d68";
const VIOLET = "#6c5bc4";

let sequence = 0;
const nextId = (prefix = "el") => `${prefix}_${++sequence}`;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function jitterLine(x1, y1, x2, y2, seed, options = {}) {
  const { amplitude = 1.15, segments = 12, bow = 0.9, overshoot = 0 } = options;
  const random = mulberry32(seed);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy) || 1;
  const nx = -dy / length;
  const ny = dx / length;
  const angle = Math.atan2(dy, dx);
  const startOver = (random() - 0.2) * overshoot;
  const endOver = (random() - 0.2) * overshoot;
  const sx = x1 - Math.cos(angle) * startOver;
  const sy = y1 - Math.sin(angle) * startOver;
  const ex = x2 + Math.cos(angle) * endOver;
  const ey = y2 + Math.sin(angle) * endOver;
  const points = [];
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const envelope = Math.sin(Math.PI * t);
    const wander = (random() - 0.5) * amplitude * envelope;
    const curve = Math.sin(Math.PI * t) * bow * (random() > 0.5 ? 1 : -1);
    points.push([sx + dx * t + nx * (wander + curve), sy + dy * t + ny * (wander + curve)]);
  }
  return points;
}

function joinPaths(...paths) {
  const result = [];
  paths.forEach((path, index) => {
    if (!path.length) return;
    const points = index === 0 ? path : path.slice(1);
    result.push(...points);
  });
  return result;
}

function freehand(points, options = {}) {
  return {
    id: nextId("ink"),
    kind: "stroke",
    tool: options.tool || "pen",
    points: points.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]),
    color: options.color || INK,
    width: options.width || 2.4,
    opacity: options.opacity ?? 1,
    dash: options.dash || null,
  };
}

function line(elId, x1, y1, x2, y2, options = {}) {
  return freehand(jitterLine(x1, y1, x2, y2, hashSeed(elId), options), options);
}

function wobblyBox(x, y, w, h, seed, options = {}) {
  const random = mulberry32(hashSeed(seed));
  const over = options.overshoot ?? 5;
  const amp = options.amplitude ?? 1;
  const a = jitterLine(x, y, x + w, y, hashSeed(seed + "a"), { amplitude: amp, overshoot: over, segments: 14 });
  const b = jitterLine(x + w, y, x + w, y + h, hashSeed(seed + "b"), { amplitude: amp, overshoot: over, segments: 10 });
  const c = jitterLine(x + w, y + h, x, y + h, hashSeed(seed + "c"), { amplitude: amp, overshoot: over, segments: 14 });
  const d = jitterLine(x, y + h, x, y, hashSeed(seed + "d"), { amplitude: amp, overshoot: over, segments: 10 });
  // A tiny second pass at one corner makes the box feel genuinely drawn.
  const corner = jitterLine(x + w, y, x + w + random() * 5, y + 8, hashSeed(seed + "e"), {
    amplitude: 0.8,
    segments: 4,
  });
  return freehand(joinPaths(a, b, c, d, corner), { ...options, width: options.width || 2.1 });
}

function arrow(elId, x1, y1, x2, y2, options = {}) {
  const main = line(`${elId}-main`, x1, y1, x2, y2, options);
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const length = options.head || 14;
  const spread = options.spread || 0.48;
  const left = line(
    `${elId}-left`,
    x2,
    y2,
    x2 - Math.cos(angle - spread) * length,
    y2 - Math.sin(angle - spread) * length,
    { ...options, overshoot: 0, segments: 5 },
  );
  const right = line(
    `${elId}-right`,
    x2,
    y2,
    x2 - Math.cos(angle + spread) * length,
    y2 - Math.sin(angle + spread) * length,
    { ...options, overshoot: 0, segments: 5 },
  );
  return [main, left, right];
}

function circleSketch(cx, cy, rx, ry, seed, options = {}) {
  const random = mulberry32(hashSeed(seed));
  const points = [];
  const turns = options.turns || 1.04;
  const steps = options.steps || 52;
  for (let i = 0; i <= steps; i += 1) {
    const angle = -Math.PI * 0.7 + (Math.PI * 2 * turns * i) / steps;
    const drift = 1 + (random() - 0.5) * 0.045;
    points.push([cx + Math.cos(angle) * rx * drift, cy + Math.sin(angle) * ry * drift]);
  }
  return freehand(points, options);
}

function underline(elId, x1, y, x2, options = {}) {
  return line(`${elId}-u`, x1, y, x2, y + (options.tilt || 0), {
    width: 2.1,
    amplitude: 1.4,
    bow: 1.2,
    segments: 14,
    ...options,
  });
}

function highlighter(elId, x1, y1, x2, y2, color, options = {}) {
  return line(`${elId}-hl`, x1, y1, x2, y2, {
    tool: "highlighter",
    color,
    width: options.width || 24,
    opacity: options.opacity ?? 0.38,
    amplitude: 2,
    segments: 6,
  });
}

function check(elId, x, y, size = 12, color = GREEN) {
  return freehand(
    joinPaths(
      jitterLine(x, y, x + size * 0.38, y + size * 0.55, hashSeed(elId + "1"), { segments: 4, amplitude: 0.5 }),
      jitterLine(x + size * 0.38, y + size * 0.55, x + size, y - size * 0.3, hashSeed(elId + "2"), {
        segments: 5,
        amplitude: 0.5,
      }),
    ),
    { color, width: 2.4, tool: "pen" },
  );
}

function sparkle(elId, cx, cy, r = 9, color = BLUE) {
  return [
    line(`${elId}-s1`, cx - r, cy, cx + r, cy, { color, width: 1.7, segments: 4, amplitude: 0.4 }),
    line(`${elId}-s2`, cx, cy - r, cx, cy + r, { color, width: 1.7, segments: 4, amplitude: 0.4 }),
    line(`${elId}-s3`, cx - r * 0.55, cy - r * 0.55, cx + r * 0.55, cy + r * 0.55, {
      color,
      width: 1.2,
      segments: 3,
      amplitude: 0.2,
    }),
    line(`${elId}-s4`, cx - r * 0.55, cy + r * 0.55, cx + r * 0.55, cy - r * 0.55, {
      color,
      width: 1.2,
      segments: 3,
      amplitude: 0.2,
    }),
  ];
}

function text(x, y, value, options = {}) {
  return {
    id: nextId("txt"),
    kind: "text",
    x,
    y,
    text: value,
    fontSize: options.size || 22,
    color: options.color || INK,
    weight: options.weight || 600,
    rotation: options.rotation || 0,
    font: options.font || "hand",
    lineHeight: options.lineHeight || 1.08,
    opacity: options.opacity ?? 1,
  };
}

function sticky(x, y, w, h, color, value, options = {}) {
  return {
    id: nextId("note"),
    kind: "note",
    x,
    y,
    w,
    h,
    color,
    text: value,
    fontSize: options.size || 22,
    colorText: options.textColor || "#33302a",
    rotation: options.rotation || 0,
    shadow: true,
  };
}

const STICKY_BLUE = "#dce9ff";
const STICKY_YELLOW = "#fff0b2";
const STICKY_PINK = "#ffdbe5";
const STICKY_GREEN = "#ddf1d7";
const STICKY_ORANGE = "#ffe3c4";

function pricingBoard() {
  const elements = [];
  elements.push(highlighter("p1-hl1", 76, 133, 310, 133, "#f0d36a", { width: 18 }));
  elements.push(
    text(76, 44, "LUMA", { size: 30, weight: 600 }),
    text(78, 86, "SAAS PRICING / V2", { size: 15, color: MUTED, weight: 500 }),
    text(760, 60, "MONTHLY  /  YEARLY −20%", { size: 18, weight: 500 }),
    line("p1-chip", 752, 52, 1034, 50, { width: 1.7, color: MUTED, segments: 8, amplitude: 0.6 }),
    line("p1-chip2", 752, 86, 1034, 84, { width: 1.7, color: MUTED, segments: 8, amplitude: 0.6 }),
    text(76, 162, "Simple plans for", { size: 51 }),
    text(76, 219, "growing teams.", { size: 51 }),
    line("p1-headline", 80, 276, 378, 276, { width: 2.2, color: BLUE, segments: 9, amplitude: 1.3 }),
    text(80, 294, "Pick a plan. Upgrade anytime. No surprise invoices.", { size: 20, color: MUTED, weight: 500 }),
    text(844, 138, "mostly real ↘", { size: 17, color: BLUE, rotation: -4, weight: 500 }),
    ...arrow("p1-arrow", 930, 166, 894, 307, { color: BLUE, width: 1.6, head: 10 }),
    ...sparkle("p1-star", 690, 230, 13, BLUE),
  );

  const cards = [
    { x: 76, name: "STARTER", price: "$12", sub: "/mo", desc: "For small teams.", button: "Choose Starter →" },
    { x: 400, name: "GROWTH", price: "$29", sub: "/mo", desc: "For teams in motion.", button: "Choose Growth →" },
    { x: 724, name: "SCALE", price: "$79", sub: "/mo", desc: "For serious momentum.", button: "Choose Scale →" },
  ];
  cards.forEach((card, index) => {
    elements.push(wobblyBox(card.x, 336, 288, 320, `p1-card-${index}`, { overshoot: 6 }));
    if (index === 1) {
      elements.push(highlighter("p1-highlight-2", card.x + 16, 370, card.x + 165, 368, "#d9e29f", { width: 34 }));
      elements.push(...sparkle("p1-card-star", card.x + 260, 357, 9, BLUE));
      elements.push(text(card.x + 173, 346, "MOST LOVED", { size: 13, color: BLUE, weight: 600, rotation: 3 }));
    }
    elements.push(
      text(card.x + 22, 365, card.name, { size: 23 }),
      text(card.x + 22, 406, card.price, { size: 43, weight: 600 }),
      text(card.x + 114, 426, card.sub, { size: 16, color: MUTED, weight: 500 }),
      line(`p1-div-${index}`, card.x + 22, 472, card.x + 266, 471, {
        width: 1.4,
        color: "#c9c2b5",
        segments: 10,
        amplitude: 0.5,
      }),
      text(card.x + 22, 490, card.desc, { size: 17, color: MUTED, weight: 500 }),
    );
    const features = index === 0 ? ["3 projects", "10 GB storage"] : index === 1 ? ["Unlimited projects", "100 GB storage"] : ["SSO + audit log", "1 TB storage"];
    features.forEach((feature, featureIndex) => {
      const y = 529 + featureIndex * 34;
      elements.push(check(`p1-check-${index}-${featureIndex}`, card.x + 24, y + 10, 12, index === 1 ? BLUE : GREEN));
      elements.push(text(card.x + 46, y, feature, { size: 17, weight: 500 }));
    });
    elements.push(wobblyBox(card.x + 22, 595, 244, 40, `p1-button-${index}`, { overshoot: 3, width: 1.8 }));
    elements.push(text(card.x + 50, 606, card.button, { size: 17, color: index === 1 ? BLUE : INK }));
  });

  elements.push(
    text(76, 683, "annual saves 20%", { size: 16, color: MUTED, weight: 500 }),
    ...sparkle("p1-foot-star", 1010, 676, 7, MUTED),
  );
  return elements;
}

function mathBoard() {
  const elements = [];
  elements.push(highlighter("m1-hl-title", 74, 98, 500, 98, "#cfe6bb", { width: 15 }));
  elements.push(
    text(76, 49, "COMPOUND INTEREST", { size: 39, weight: 600 }),
    text(78, 106, "the money question, worked through", { size: 17, color: MUTED, weight: 500 }),
    text(78, 154, "A = P (1 + r/n)", { size: 52, weight: 500 }),
    highlighter("m1-hl-formula", 80, 212, 458, 212, "#f1d66c", { width: 24 }),
    text(78, 242, "solve for A → future value", { size: 19, color: GREEN, weight: 500 }),
  );
  elements.push(...arrow("m1-arrow1", 445, 262, 610, 262, { color: GREEN, width: 1.8, head: 11 }));
  elements.push(text(472, 276, "plug in the numbers", { size: 18, color: GREEN, rotation: -2, weight: 500 }));

  const params = [
    ["P", "$8,000", "present value"],
    ["r", "6.5%", "per year"],
    ["n", "12", "monthly"],
    ["t", "7", "years"],
  ];
  params.forEach(([symbol, value, unit], index) => {
    const y = 344 + index * 61;
    elements.push(
      text(84, y, symbol, { size: 30, color: BLUE, weight: 600 }),
      text(138, y + 2, value, { size: 30, weight: 600 }),
      text(316, y + 9, unit, { size: 16, color: MUTED, weight: 500 }),
    );
    elements.push(line(`m1-param-line-${index}`, 78, y + 41, 202, y + 41, {
      width: 1.2,
      color: "#d2cbbf",
      segments: 8,
      amplitude: 0.4,
    }));
  });
  elements.push(circleSketch(388, 371, 50, 27, "m1-circle-r", { color: GREEN, width: 2, turns: 1.12 }));

  const flow = [
    { y: 153, label: "monthly rate", value: "r/n = 0.5417%", accent: "#eaf1df" },
    { y: 291, label: "number of periods", value: "n · t = 84", accent: "#fff0b2" },
    { y: 429, label: "growth factor", value: "(1.005417)⁸⁴ ≈ 1.5742", accent: "#e7e2fa" },
    { y: 567, label: "the answer", value: "A ≈ $12,593.91", accent: "#d9f0e3" },
  ];
  flow.forEach((item, index) => {
    elements.push(wobblyBox(680, item.y, 342, 98, `m1-flow-${index}`, { overshoot: 4 }));
    elements.push(text(702, item.y + 18, item.label, { size: 15, color: MUTED, weight: 500 }));
    elements.push(text(702, item.y + 49, item.value, { size: 26, weight: 600 }));
    if (index < flow.length - 1) {
      elements.push(...arrow(`m1-flow-arrow-${index}`, 850, item.y + 99, 850, flow[index + 1].y - 4, {
        color: index === 1 ? GREEN : MUTED,
        width: 1.7,
        head: 9,
      }));
    }
  });
  elements.push(circleSketch(868, 328, 112, 22, "m1-circle-84", { color: GREEN, width: 1.9, turns: 1.05 }));
  elements.push(text(78, 604, "0.065 ÷ 12 = 0.0054167", { size: 25, color: MUTED, weight: 500, rotation: -1 }));
  elements.push(line("m1-calc-underline", 80, 637, 340, 637, { width: 1.6, color: MUTED, segments: 10 }));
  elements.push(text(78, 656, "interest = A − P = $4,593.91", { size: 19, color: GREEN, weight: 500 }));
  elements.push(...sparkle("m1-spark", 632, 590, 12, VIOLET));
  elements.push(text(1002, 678, "✓ check it", { size: 18, color: GREEN, rotation: 4, weight: 500 }));
  return elements;
}

function architectureBoard() {
  const elements = [];
  elements.push(highlighter("a1-hl", 76, 96, 340, 96, "#f3ce91", { width: 15 }));
  elements.push(
    text(76, 48, "ORDER SYSTEM / V1", { size: 37, weight: 600 }),
    text(78, 104, "rough sketch → a diagram we can ship", { size: 17, color: MUTED, weight: 500 }),
  );

  elements.push(wobblyBox(68, 273, 208, 116, "a1-user"));
  elements.push(text(88, 293, "USER", { size: 24 }));
  elements.push(text(88, 331, "web + mobile", { size: 17, color: MUTED, weight: 500 }));
  elements.push(text(88, 358, "one entry point", { size: 15, color: MUTED, weight: 500 }));

  elements.push(wobblyBox(350, 267, 246, 128, "a1-gateway", { overshoot: 6 }));
  elements.push(text(370, 288, "API GATEWAY", { size: 24 }));
  elements.push(text(370, 327, "auth · rate limit", { size: 16, color: MUTED, weight: 500 }));
  elements.push(text(370, 351, "routing / TLS", { size: 16, color: MUTED, weight: 500 }));

  elements.push(wobblyBox(716, 152, 274, 106, "a1-cache"));
  elements.push(text(738, 170, "REDIS", { size: 24, color: BLUE }));
  elements.push(text(738, 206, "hot data · TTL 60s", { size: 17, color: MUTED, weight: 500 }));
  elements.push(text(738, 230, "sessions + orders", { size: 14, color: MUTED, weight: 500 }));

  elements.push(wobblyBox(716, 390, 274, 116, "a1-db", { overshoot: 5 }));
  elements.push(text(738, 410, "POSTGRES", { size: 24, color: GREEN }));
  elements.push(text(738, 448, "orders · users", { size: 17, color: MUTED, weight: 500 }));
  elements.push(text(738, 472, "source of truth", { size: 14, color: MUTED, weight: 500 }));
  elements.push(circleSketch(843, 531, 47, 15, "a1-db-circle", { color: GREEN, width: 1.5, turns: 1.05 }));

  elements.push(...arrow("a1-user-gw", 280, 329, 343, 329, { color: INK, width: 2, head: 12 }));
  elements.push(text(288, 294, "HTTPS", { size: 14, color: MUTED, weight: 500 }));
  elements.push(...arrow("a1-gw-cache", 600, 305, 709, 229, { color: BLUE, width: 1.9, head: 11 }));
  elements.push(text(607, 251, "read", { size: 16, color: BLUE, rotation: -23, weight: 500 }));
  elements.push(...arrow("a1-gw-db", 599, 363, 709, 431, { color: GREEN, width: 1.9, head: 11 }));
  elements.push(text(627, 410, "write", { size: 16, color: GREEN, rotation: 20, weight: 500 }));
  elements.push(...arrow("a1-cache-fallback", 850, 262, 604, 382, { color: MUTED, width: 1.4, head: 8, dash: [8, 8] }));
  elements.push(text(696, 334, "fallback", { size: 14, color: MUTED, rotation: -34, weight: 500 }));

  elements.push(sticky(66, 470, 236, 154, STICKY_YELLOW, "constraint\np95 < 200ms\n\ncache the hot path", {
    size: 22,
    rotation: -1.5,
  }));
  elements.push(...arrow("a1-note-arrow", 307, 520, 338, 476, { color: ORANGE, width: 1.5, head: 8 }));
  elements.push(text(76, 659, "sync  ——    async  - - -", { size: 17, color: MUTED, weight: 500 }));
  elements.push(text(712, 572, "Kafka? next iteration ↘", { size: 18, color: ORANGE, rotation: 2, weight: 500 }));
  elements.push(...sparkle("a1-spark", 1012, 318, 10, ORANGE));
  elements.push(text(905, 89, "keep it legible!", { size: 17, color: MUTED, rotation: 3, weight: 500 }));
  return elements;
}

function notesBoard() {
  const elements = [];
  elements.push(highlighter("n1-hl", 75, 124, 470, 124, "#f4c6d2", { width: 17 }));
  elements.push(
    text(76, 48, "ONBOARDING RETRO", { size: 38, weight: 600 }),
    text(78, 102, "06.12  ·  product growth  ·  5 people", { size: 17, color: MUTED, weight: 500 }),
  );

  elements.push(sticky(68, 181, 242, 178, STICKY_BLUE, "day-1 drop-off\n32%\n\nstill too high", {
    size: 25,
    rotation: -1.8,
  }));
  elements.push(circleSketch(198, 246, 64, 28, "n1-circle", { color: ROSE, width: 2, turns: 1.1 }));
  elements.push(sticky(356, 133, 246, 186, STICKY_YELLOW, "onboarding is\n7 steps\n\ncut to 3", {
    size: 26,
    rotation: 1.3,
  }));
  elements.push(sticky(675, 185, 252, 169, STICKY_PINK, "\"make a template\nwizard instead\"\n\n— Lin", {
    size: 22,
    rotation: -1.1,
  }));
  elements.push(sticky(356, 399, 246, 171, STICKY_GREEN, "DECIDE\nQ3 launch\n−10pp churn", {
    size: 24,
    rotation: 0.8,
  }));
  elements.push(sticky(681, 414, 246, 169, STICKY_ORANGE, "ACTION\n@Zhou: prototype 6/19\n@Lin: metrics\n@Chen: scope", {
    size: 19,
    rotation: -1.3,
  }));

  elements.push(...arrow("n1-arrow-1", 316, 250, 348, 231, { color: ROSE, width: 1.8, head: 10 }));
  elements.push(...arrow("n1-arrow-2", 606, 209, 667, 242, { color: ROSE, width: 1.8, head: 10 }));
  elements.push(...arrow("n1-arrow-3", 490, 323, 476, 391, { color: ROSE, width: 1.8, head: 10 }));
  elements.push(...arrow("n1-arrow-4", 611, 474, 671, 488, { color: ROSE, width: 1.8, head: 10 }));
  elements.push(...sparkle("n1-star", 998, 124, 13, ROSE));
  elements.push(text(770, 627, "→ turn this into minutes", { size: 21, color: ROSE, rotation: -1, weight: 500 }));
  elements.push(...arrow("n1-finish", 966, 660, 1042, 660, { color: ROSE, width: 1.6, head: 10 }));
  return elements;
}

export const PRESET_DRAWINGS = {
  "sketch-to-ui": { title: "SaaS 定价页", elements: pricingBoard() },
  "math-compound": { title: "复利终值", elements: mathBoard() },
  "rough-to-architecture": { title: "订单系统架构", elements: architectureBoard() },
  "sticky-to-minutes": { title: "引导优化复盘", elements: notesBoard() },
};
