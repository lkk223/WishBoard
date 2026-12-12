/**
 * Safe result renderers: sandboxed HTML, KaTeX math, Mermaid diagrams and a
 * small dependency-free Markdown renderer.
 */

let katexLoader = null;
let mermaidLoader = null;

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function loadScript(src, globalName) {
  return new Promise((resolve, reject) => {
    if (window[globalName]) {
      resolve(window[globalName]);
      return;
    }
    const existing = document.querySelector(`script[data-wishboard-loader="${CSS.escape(src)}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve(window[globalName]), { once: true });
      existing.addEventListener("error", reject, { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.dataset.wishboardLoader = src;
    script.addEventListener("load", () => {
      if (window[globalName]) resolve(window[globalName]);
      else reject(new Error(`${globalName} unavailable`));
    });
    script.addEventListener("error", () => reject(new Error(`Failed to load ${src}`)));
    document.head.appendChild(script);
  });
}

export function loadKatex() {
  if (window.katex) return Promise.resolve(window.katex);
  if (!katexLoader) katexLoader = loadScript("/static/vendor/katex.min.js", "katex");
  return katexLoader;
}

export function loadMermaid() {
  if (window.mermaid) return Promise.resolve(window.mermaid);
  if (!mermaidLoader) {
    mermaidLoader = loadScript("/static/vendor/mermaid.min.js", "mermaid").then((mermaid) => {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        suppressErrorRendering: true,
        maxTextSize: 14000,
        maxEdges: 260,
        // Root-level + flowchart-level are both required in Mermaid 11: without
        // this, node labels use <foreignObject> and taint the PNG canvas.
        htmlLabels: false,
        theme: "base",
        fontFamily: '"Manrope", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
        themeVariables: {
          background: "#fbf8f1",
          primaryColor: "#fbf6ec",
          primaryTextColor: "#27251f",
          primaryBorderColor: "#b9ae9b",
          secondaryColor: "#edf2df",
          secondaryTextColor: "#354025",
          secondaryBorderColor: "#a7b686",
          tertiaryColor: "#fff1cb",
          tertiaryTextColor: "#4d3c12",
          tertiaryBorderColor: "#c8ab62",
          lineColor: "#8d8578",
          edgeLabelBackground: "#fbf8f1",
          fontFamily: '"Manrope", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
          fontSize: "14px",
          nodeBorder: "#b9ae9b",
          clusterBkg: "#f2eee5",
          clusterBorder: "#d7cebd",
        },
        flowchart: {
          // Pure SVG text keeps labels sanitised and makes PNG export reliable.
          htmlLabels: false,
          curve: "basis",
          useMaxWidth: true,
          padding: 18,
          nodeSpacing: 34,
          rankSpacing: 48,
        },
      });
      return mermaid;
    });
  }
  return mermaidLoader;
}

function inlineMarkdown(raw) {
  let value = escapeHtml(raw);
  // Protect inline code before emphasis replacement.
  const codes = [];
  value = value.replace(/`([^`\n]+)`/g, (_match, code) => {
    const index = codes.push(`<code>${code}</code>`) - 1;
    return `\u0000CODE${index}\u0000`;
  });
  value = value.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  value = value.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  value = value.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  // Links are shown as text: snapshot documents never need outbound anchors.
  value = value.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<span class="md-url">$1</span>');
  value = value.replace(/\u0000CODE(\d+)\u0000/g, (_match, index) => codes[Number(index)]);
  return value;
}

function renderTable(lines) {
  const rows = lines.map((line) =>
    line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim()),
  );
  if (!rows.length) return "";
  const separatorIndex = rows.findIndex((row) => row.every((cell) => /^:?-{2,}:?$/.test(cell)));
  const hasHeader = separatorIndex === 1 || (separatorIndex === 0 && rows.length > 1);
  let header = null;
  let body = rows;
  if (hasHeader) {
    header = rows[0];
    body = rows.slice(separatorIndex + 1);
  }
  const thead = header ? `<thead><tr>${header.map((cell) => `<th>${inlineMarkdown(cell)}</th>`).join("")}</tr></thead>` : "";
  const tbody = `<tbody>${body
    .map((row) => `<tr>${row.map((cell) => `<td>${inlineMarkdown(cell)}</td>`).join("")}</tr>`)
    .join("")}</tbody>`;
  return `<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`;
}

function isTableRow(line) {
  return /^\s*\|?.+\|.+\|?\s*$/.test(line);
}

export function renderMarkdown(markdown) {
  const source = String(markdown || "").replace(/\r\n?/g, "\n").trim();
  if (!source) return "";
  const lines = source.split("\n");
  const html = [];
  let paragraph = [];
  let list = null;
  let inCode = false;
  let codeLines = [];
  let quote = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      html.push(`<p>${paragraph.map(inlineMarkdown).join("<br>")}</p>`);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      const tag = list.ordered ? "ol" : "ul";
      const items = list.items
        .map((item) => {
          let content = item.text;
          let className = "";
          if (!list.ordered) {
            const task = content.match(/^\[([ xX])\]\s*(.*)$/);
            if (task) {
              const checked = task[1].toLowerCase() === "x";
              content = `<span class="md-check ${checked ? "is-checked" : ""}">${checked ? "✓" : ""}</span>${inlineMarkdown(task[2])}`;
              className = ' class="task-item"';
            } else {
              content = inlineMarkdown(content);
            }
          } else {
            content = inlineMarkdown(content);
          }
          return `<li${className}>${content}</li>`;
        })
        .join("");
      html.push(`<${tag}>${items}</${tag}>`);
      list = null;
    }
  };
  const flushQuote = () => {
    if (quote.length) {
      html.push(`<blockquote>${quote.map(inlineMarkdown).join("<br>")}</blockquote>`);
      quote = [];
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      flushParagraph();
      flushList();
      flushQuote();
      if (inCode) {
        html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        inCode = false;
        codeLines = [];
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      flushList();
      flushQuote();
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      flushQuote();
      const level = heading[1].length;
      html.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }
    if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) {
      flushParagraph();
      flushList();
      flushQuote();
      html.push("<hr>");
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      flushParagraph();
      flushList();
      quote.push(line.replace(/^\s*>\s?/, ""));
      continue;
    }
    flushQuote();
    if (isTableRow(line)) {
      const tableLines = [line];
      while (index + 1 < lines.length && isTableRow(lines[index + 1]) && lines[index + 1].trim()) {
        tableLines.push(lines[index + 1]);
        index += 1;
      }
      if (tableLines.length >= 2) {
        flushParagraph();
        flushList();
        html.push(renderTable(tableLines));
        continue;
      }
    }
    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph();
      const orderedList = !!ordered;
      if (!list || list.ordered !== orderedList) {
        flushList();
        list = { ordered: orderedList, items: [] };
      }
      const rawText = (ordered ? ordered[1] : unordered[1]) || "";
      // Task syntax must be interpreted before inline escaping.
      list.items.push({ text: rawText });
      continue;
    }
    flushList();
    paragraph.push(line);
  }

  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }
  flushParagraph();
  flushList();
  flushQuote();
  return html.join("\n");
}

async function typeset(element, latex, displayMode = false) {
  if (!element) return;
  try {
    const katex = await loadKatex();
    katex.render(String(latex || ""), element, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      output: "html",
    });
  } catch {
    element.textContent = String(latex || "");
    element.classList.add("math-fallback");
  }
}

export async function renderMathResult(container, payload) {
  const steps = Array.isArray(payload.steps) ? payload.steps : [];
  const assumptions = Array.isArray(payload.assumptions) ? payload.assumptions : [];
  const wrapper = document.createElement("section");
  wrapper.className = "math-result";
  wrapper.innerHTML = `
    <div class="math-hero">
      <div class="result-kicker"><span></span> TRANSCRIBED FROM INK</div>
      <div class="math-expression" data-math="main"></div>
      <p class="math-summary">${escapeHtml(payload.summary || "已完成公式识别与推导。")}</p>
    </div>
    ${
      payload.answer
        ? `<div class="answer-card">
            <div class="answer-label">FINAL ANSWER</div>
            <div class="answer-formula" data-math="answer"></div>
            <div class="answer-glow" aria-hidden="true"></div>
          </div>`
        : ""
    }
    <div class="math-steps">
      <div class="section-label">STEP BY STEP <span>${String(steps.length).padStart(2, "0")}</span></div>
      ${steps
        .map(
          (step, index) => `
            <article class="math-step">
              <div class="math-step-index">${String(index + 1).padStart(2, "0")}</div>
              <div class="math-step-body">
                <h4>${escapeHtml(step.title || `步骤 ${index + 1}`)}</h4>
                ${step.latex ? `<div class="step-formula" data-math="step-${index}"></div>` : ""}
                ${step.explanation ? `<p>${escapeHtml(step.explanation)}</p>` : ""}
              </div>
            </article>`,
        )
        .join("")}
    </div>
    ${
      assumptions.length
        ? `<details class="assumptions">
            <summary>读图假设与口径 <span>${assumptions.length}</span></summary>
            <ul>${assumptions.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
          </details>`
        : ""
    }
  `;
  container.replaceChildren(wrapper);
  await typeset(wrapper.querySelector('[data-math="main"]'), payload.latex || "", true);
  if (payload.answer) {
    await typeset(wrapper.querySelector('[data-math="answer"]'), payload.answer, false);
  }
  await Promise.all(
    steps.map((step, index) => typeset(wrapper.querySelector(`[data-math="step-${index}"]`), step.latex || "", false)),
  );
  return wrapper;
}

export function renderHtmlResult(container, payload) {
  const notes = Array.isArray(payload.design_notes) ? payload.design_notes : [];
  const wrapper = document.createElement("div");
  wrapper.className = "html-result";
  wrapper.innerHTML = `
    <div class="iframe-chrome">
      <div class="chrome-dots"><i></i><i></i><i></i></div>
      <span class="chrome-url"><span class="lock-dot"></span> wishboard.prototype / sandboxed</span>
      <span class="chrome-live"><i></i> LIVE</span>
    </div>
    <div class="prototype-frame-wrap">
      <iframe
        class="prototype-frame"
        title="生成的交互原型"
        sandbox="allow-scripts"
        referrerpolicy="no-referrer"
        loading="eager"
      ></iframe>
    </div>
    ${
      notes.length
        ? `<div class="design-notes">
            <div class="design-notes-head"><span>DESIGN NOTES</span><span>${notes.length} decisions</span></div>
            <ol>${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ol>
          </div>`
        : ""
    }
  `;
  const iframe = wrapper.querySelector("iframe");
  iframe.srcdoc = payload.html || "";
  container.replaceChildren(wrapper);
  return { iframe };
}

export async function renderNotesResult(container, payload) {
  const wrapper = document.createElement("div");
  wrapper.className = "minutes-result";
  wrapper.innerHTML = `
    <div class="document-header">
      <div>
        <div class="result-kicker"><span></span> ACTION DOCUMENT</div>
        <h3>从便签到行动</h3>
      </div>
      <div class="document-stamp">AUTO<br>MINUTES</div>
    </div>
    <div class="markdown-doc">${renderMarkdown(payload.markdown || "")}</div>
  `;
  container.replaceChildren(wrapper);
  return wrapper;
}

export async function renderDiagramResult(container, payload) {
  const wrapper = document.createElement("div");
  wrapper.className = "diagram-result";
  wrapper.innerHTML = `
    <div class="diagram-card">
      <div class="diagram-toolbar">
        <div class="result-kicker"><span></span> MERMAID · LIVE SVG</div>
        <div class="diagram-zoom" role="group" aria-label="图表缩放">
          <button type="button" data-diagram-zoom="out" aria-label="缩小">−</button>
          <button type="button" data-diagram-zoom="reset" aria-label="重置缩放"><span>100%</span></button>
          <button type="button" data-diagram-zoom="in" aria-label="放大">+</button>
        </div>
      </div>
      <div class="diagram-viewport">
        <div class="diagram-loading"><span></span> 正在排版标准图表…</div>
        <div class="diagram-stage" hidden></div>
      </div>
      ${payload.caption ? `<p class="diagram-caption">${escapeHtml(payload.caption)}</p>` : ""}
      ${
        Array.isArray(payload.notes) && payload.notes.length
          ? `<ul class="diagram-notes">${payload.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul>`
          : ""
      }
    </div>
  `;
  container.replaceChildren(wrapper);

  const viewport = wrapper.querySelector(".diagram-viewport");
  const stage = wrapper.querySelector(".diagram-stage");
  const loading = wrapper.querySelector(".diagram-loading");
  const percent = wrapper.querySelector('[data-diagram-zoom="reset"] span');
  let scale = 1;
  let translateX = 0;
  let translateY = 0;
  let dragging = null;

  const applyTransform = () => {
    if (!stage.firstElementChild) return;
    stage.firstElementChild.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scale})`;
    stage.firstElementChild.style.transformOrigin = "center top";
    percent.textContent = `${Math.round(scale * 100)}%`;
  };
  const setScale = (next) => {
    scale = Math.min(2.6, Math.max(0.55, next));
    if (scale <= 1) {
      translateX = 0;
      translateY = 0;
    }
    applyTransform();
  };

  wrapper.querySelectorAll("[data-diagram-zoom]").forEach((button) => {
    button.addEventListener("click", () => {
      const action = button.dataset.diagramZoom;
      if (action === "in") setScale(scale + 0.18);
      else if (action === "out") setScale(scale - 0.18);
      else {
        scale = 1;
        translateX = 0;
        translateY = 0;
        applyTransform();
      }
    });
  });

  viewport.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || scale <= 1) return;
    dragging = { x: event.clientX, y: event.clientY, tx: translateX, ty: translateY };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add("is-dragging");
  });
  viewport.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    translateX = dragging.tx + (event.clientX - dragging.x);
    translateY = dragging.ty + (event.clientY - dragging.y);
    applyTransform();
  });
  const endDrag = () => {
    dragging = null;
    viewport.classList.remove("is-dragging");
  };
  viewport.addEventListener("pointerup", endDrag);
  viewport.addEventListener("pointercancel", endDrag);

  let svgText = "";
  try {
    const mermaid = await loadMermaid();
    const id = `wishboard-diagram-${Date.now().toString(36)}`;
    const safeSource = String(payload.mermaid || "").replace(/<br\s*\/?>/gi, " · ");
    const { svg } = await mermaid.render(id, safeSource);
    stage.innerHTML = svg;
    const svgElement = stage.querySelector("svg");
    if (svgElement) {
      svgElement.removeAttribute("height");
      svgElement.style.maxWidth = "100%";
      svgElement.style.width = "100%";
      svgElement.style.height = "auto";
      svgText = svgElement.outerHTML;
    }
    loading.remove();
    stage.hidden = false;
    applyTransform();
  } catch (error) {
    loading.innerHTML = `<strong>图表渲染失败</strong><span>Mermaid 语法未通过校验，已保留源码视图。</span>`;
    loading.classList.add("is-error");
    // Keep the source available without dumping internal stack traces.
    svgText = "";
  }

  return {
    element: wrapper,
    getSvgText: () => svgText,
    getSvgElement: () => stage.querySelector("svg"),
  };
}

export async function renderActionPreview(result, container) {
  if (!result || !result.preview_type) return null;
  switch (result.preview_type) {
    case "html":
      return renderHtmlResult(container, { ...result.payload, summary: result.summary });
    case "math": {
      const copy = { ...result.payload, summary: result.summary };
      return renderMathResult(container, copy);
    }
    case "diagram":
      return renderDiagramResult(container, result.payload);
    case "markdown":
      return renderNotesResult(container, result.payload);
    default:
      container.textContent = "暂不支持的结果类型。";
      return null;
  }
}
