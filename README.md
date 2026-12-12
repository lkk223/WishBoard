<div align="center">

<img src="app/static/favicon.svg" width="76" alt="WishBoard icon">

# WishBoard

**万能 AI 交互白板 · 左边随手画，右边直接出结果。**

没有聊天框。画布就是提示词。

[![test](https://github.com/lkk223/WishBoard/actions/workflows/ci.yml/badge.svg)](https://github.com/lkk223/WishBoard/actions/workflows/ci.yml)
[![Python 3.11](https://img.shields.io/badge/python-3.11-3776ab?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-async-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![No build step](https://img.shields.io/badge/frontend-zero--build-f2d36b)](#quick-start)
[![License: MIT](https://img.shields.io/badge/license-MIT-22231e.svg)](LICENSE)

[为什么是白板](#为什么是白板) · [快速开始](#快速开始) · [两种模式](#demo-模式与-live-模式) · [架构](#架构) · [English](#english)

</div>

<br>

<img src="docs/screenshots/02-sketch-to-ui.png" alt="WishBoard 工作台：左边手绘 SaaS 定价页，右边实时生成可交互网页" width="100%">

<div align="center"><sub>左：手绘 SaaS 定价页草图 · 中：四个固定意图按钮 · 右：可交互原型与自动快照状态</sub></div>

---

## 为什么是白板

传统物理白板很适合思考，却有一个致命的缺点：**一擦就没**。  
传统聊天机器人很适合生成内容，却要求用户先学会写一段好提示词。

WishBoard 把两件更有价值的事拼在一起：

- **思考留在白板上。** 手绘、框图、公式、便签都在同一张无限画布上，笔触可撤销、可缩放，也可以随时保存成快照。
- **意图不用写成长文。** 画完以后，只点一次「生成交互原型 / 识别公式并演算 / 整理为标准图表 / 沉淀为会议纪要」，右侧直接产出结果。
- **结果不是一段回答，而是可交付物。** 能点击的 HTML 原型、可复制的 LaTeX、可导出的 SVG / PNG 图表，以及可下载的 Markdown 纪要。
- **白板即许愿池。** 用户不需要理解 LaTeX、Mermaid 或设计软件；随手两笔加上几个关键词，就足够开始。

> 「我没有让 AI 多一个输入框，而是让白板多一个出口。」

<br>

## 核心特性

| 能力 | 实现 |
| --- | --- |
| **左画右出** | HTML5 Canvas 手绘引擎 + 右侧结果工作台，全程没有底部聊天输入框 |
| **四个固定意图** | 生成交互原型、识别公式并演算、整理为标准图表、沉淀为会议纪要 |
| **四套真实笔迹案例** | SaaS 定价页、复利终值、订单系统架构、引导优化复盘；一键加载、可编辑、可擦除 |
| **完整绘图工具** | 画笔、荧光笔、矩形、圆形、箭头、文字便签、橡皮擦、撤销/重做、缩放/平移、PNG 导出 |
| **iPad / 触控板** | Pointer Events、双指缩放与平移、触屏友好工具栏 |
| **安全的交互预览** | 严格 `sandbox` iframe + 服务端注入 CSP，生成页面可点击但无法访问父页面或外网 |
| **公式演算** | 手写公式 → 标准 LaTeX → KaTeX 逐步推导与最终结果 |
| **可缩放图表** | Mermaid 实时渲染、SVG 导出、PNG 导出、源码视图 |
| **结构化纪要** | 便签 → Markdown 会议文档，含背景、决策、负责人、截止时间与风险 |
| **白板快照库** | SQLite 持久化，自动保存缩略图 / 结果 / 模式 / 时间；可回看、恢复画布、重命名、删除 |
| **SSE 状态流** | `截取画布 → 视觉理解 → 结构化生成 → 渲染完成` 四阶段实时推送，附带耗时、Token 与费用估算 |
| **双模式** | 默认离线 `DEMO_MODE=true`；配置 Key 后可一键切到 `LIVE MODE`，调用任意 OpenAI 兼容视觉模型 |

### 四个意图，而不是一个提示词输入框

1. **生成交互原型** — 把草图变成可点击的单文件 HTML/CSS/JS，支持复制、下载与沙箱预览。
2. **识别公式并演算** — 把手写公式转写为 LaTeX，输出步骤与最终数值。
3. **整理为标准图表** — 把歪扭方框与连线重排为可缩放、可导出的 Mermaid / SVG。
4. **沉淀为会议纪要** — 把零散便签提炼为带行动项表格的 Markdown 文档。

<br>

## 界面一览

| 初始画布 | 草图变网页 |
| --- | --- |
| <img src="docs/screenshots/01-initial-canvas.png" alt="WishBoard 初始画布与许愿意图栏"> | <img src="docs/screenshots/02-sketch-to-ui.png" alt="草图转可交互 SaaS 定价页"> |
| **手写公式演算** | **乱线变架构图** |
| <img src="docs/screenshots/03-math-derivation.png" alt="手写复利公式识别为 LaTeX 并逐步演算"> | <img src="docs/screenshots/04-architecture-diagram.png" alt="手绘订单系统转为 Mermaid 架构图"> |
| **便签变行动文档** | **白板快照库** |
| <img src="docs/screenshots/05-action-minutes.png" alt="会议便签提炼为含负责人和截止时间的 Markdown 纪要"> | <img src="docs/screenshots/06-snapshot-archive.png" alt="SQLite 白板快照库，含缩略图和恢复操作"> |

截图由真实运行的 Chrome 驱动生成，不是设计稿。截图脚本会同时检查浏览器控制台、页面异常、失败请求，以及是否出现任何非本地网络请求。

<br>

## 快速开始

### 环境要求

- Python **3.11+**
- 无需 Node.js、无需前端构建、无需 npm install
- Chrome / Edge / Safari 任一现代浏览器

### 本地运行

```bash
git clone https://github.com/lkk223/WishBoard.git
cd WishBoard

python3.11 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt

cp .env.example .env               # 可选：DEMO 模式不配置也能直接跑
uvicorn app.main:app --reload
```

打开 <http://127.0.0.1:8000>。

首次打开时：

1. 在顶部选择任意「灵感白板」；
2. 中间的四个意图按钮会标出该案例的「推荐」动作；
3. 点一下对应按钮，观察右侧四阶段实时状态；
4. 结果完成后会自动写入 SQLite，顶部「快照库」可随时回看或恢复画布。

> **Windows PowerShell**：如果没有 `python3.11` 命令，请使用 `py -3.11 -m venv .venv`。  
> 想直接体验离线演示，不需要创建 `.env`，项目默认 `DEMO_MODE=true`。

### Docker 运行

```bash
docker compose up --build
```

打开 <http://127.0.0.1:8000>。SQLite 数据保存在命名卷 `wishboard-data` 中，重建容器不会丢失快照。若 8000 端口已被占用，可通过 `WISHBOARD_PORT` 改宿主机端口：

```bash
WISHBOARD_PORT=8080 docker compose up --build
# Windows PowerShell: $env:WISHBOARD_PORT="8080"; docker compose up --build
```

也可以直接运行镜像：

```bash
docker build -t wishboard:local .
docker run --rm -p 8000:8000 \
  -v wishboard-data:/data \
  -e DEMO_MODE=true \
  wishboard:local
```

镜像以非 root 用户 `wishboard` 运行，并内置 `HEALTHCHECK`，会请求 `/api/health`。

<br>

## DEMO 模式与 LIVE 模式

### DEMO 模式（默认）

```env
DEMO_MODE=true
```

- 无需 API Key，启动即用。
- 全部资源本地化：字体、KaTeX、Mermaid 都不走 CDN。
- 四个预设案例使用真实的 Canvas 笔迹数据，生成过程由服务端模拟四阶段 SSE，并返回高质量预置结果。
- **不发任何外网请求**——只会访问同一个 WishBoard 服务。
- 浏览器会清楚显示 `DEMO MODE`，结果信息中会标明 `demo` 模式。

DEMO 模式只接受与当前案例匹配的意图。例如「手写公式演算」案例对应「识别公式并演算」。想处理任意自由画布，请切换到 LIVE 模式。

### LIVE 模式

```env
DEMO_MODE=false
OPENAI_API_KEY=
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
```

在 `.env` 中填入你自己的 Key（不要提交 `.env`），重启服务，然后点击顶部的 `LIVE`；如果希望启动即进入 LIVE，把 `DEMO_MODE` 设为 `false`。

LIVE 模式下，前端将左侧画布导出为 PNG，通过 `httpx` 以异步请求发送给 OpenAI 兼容的视觉接口。服务端会：

- 严格解析 JSON / 代码块，必要时自动重试；
- 清洗 HTML、Mermaid、LaTeX；
- 记录真实 Token usage，并按 `.env` 中的单价估算费用；
- 自动将结果与画布写入 SQLite 快照库。

任何提供 OpenAI 兼容 `POST /chat/completions`、支持 `image_url` data URL 的视觉模型都可以接入，包括 OpenAI、Qwen-VL、OpenRouter 上的视觉模型，或厂商提供的兼容网关。

> 如果你在公开网络部署，请先加认证与限流。运行时模式切换是刻意保留的一键体验，但服务本身没有多租户鉴权，见 [SECURITY.md](SECURITY.md)。

<br>

## 配置项

所有配置都有安全默认值，统一放在 `.env`（模板见 [.env.example](.env.example)）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DEMO_MODE` | `true` | 启动时的默认模式；`true` 完全离线 |
| `OPENAI_API_KEY` | 空 | LIVE 模式的视觉模型 Key；仅保存在服务端 |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI 兼容 API 根地址，也支持完整 `/chat/completions` 地址 |
| `OPENAI_MODEL` | `gpt-4o-mini` | 视觉模型 ID |
| `OPENAI_TIMEOUT_SECONDS` | `90` | 单次模型请求超时 |
| `OPENAI_MAX_RETRIES` | `2` | JSON / 网络 / 可重试 HTTP 错误的最大重试次数 |
| `OPENAI_MAX_TOKENS` | `4096` | 模型输出上限 |
| `INPUT_COST_PER_MTOK` | `0.15` | 每 100 万输入 Token 的估算单价（美元，按你的供应商价格调整） |
| `OUTPUT_COST_PER_MTOK` | `0.60` | 每 100 万输出 Token 的估算单价（美元） |
| `DATABASE_PATH` | `data/wishboard.db` | SQLite 路径；Docker 内为 `/data/wishboard.db` |
| `DEMO_STAGE_DELAY_MS` | `420` | DEMO 每阶段模拟耗时 |
| `LIVE_STAGE_DELAY_MS` | `100` | LIVE 阶段间的最小节奏 |

费用只是**估算**，不代表账单。模型返回 usage 时优先使用真实 token 数，否则按字符数做保守估算并标记 `usage_estimated=true`。

<br>

## 架构

```mermaid
flowchart LR
    subgraph Browser["浏览器 · 零构建"]
        Canvas["左侧手绘 Canvas<br/>Pointer Events + 本地历史"]
        Wishes["中间四个意图按钮<br/>没有聊天框"]
        Workbench["右侧结果工作台<br/>iframe · KaTeX · Mermaid · Markdown"]
        ArchiveUI["快照库<br/>回看 / 恢复 / 重命名 / 删除"]
    end

    subgraph Server["FastAPI · Python 3.11"]
        API["API 路由<br/>REST + SSE"]
        Gen["生成编排<br/>四阶段状态机"]
        Demo["DEMO Engine<br/>四套内置案例"]
        Vision["Vision Client<br/>httpx · 重试 · JSON 清洗"]
        DB[("SQLite<br/>snapshots")]
    end

    LLM["OpenAI-compatible<br/>Vision API"]

    Canvas -->|"PNG + board JSON"| API
    Wishes -->|"action"| API
    API --> Gen
    Gen -->|"SSE: 截取 → 理解 → 结构化 → 渲染"| Workbench
    Gen --> Demo
    Gen -->|"LIVE only"| Vision
    Vision --> LLM
    Gen -->|"自动留档"| DB
    ArchiveUI <-->|"CRUD"| DB
```

### 请求生命周期

1. 浏览器把当前画布导出为缩略图（始终）与 PNG（仅 LIVE）。
2. `POST /api/generate/stream` 建立 SSE，返回 `meta` 与逐阶段事件。
3. DEMO 读取内置结果；LIVE 调用视觉模型并解析 JSON。
4. 生成结果经过安全清洗，自动写入 SQLite。
5. `result` 事件返回结构化结果、耗时、Token、费用与 `snapshot_id`。
6. 前端在 sandbox iframe 中渲染 HTML，或使用 KaTeX / Mermaid / 自研 Markdown 渲染器呈现其他结果。

<br>

## 项目结构

```text
WishBoard/
├── app/
│   ├── main.py              # FastAPI 路由、静态资源、错误处理
│   ├── generation.py        # 四阶段 SSE 编排、结果归档
│   ├── llm.py               # OpenAI 兼容 Vision client、重试、usage
│   ├── cleaners.py          # JSON 严格解析、CSP、Mermaid/LaTeX 清洗
│   ├── db.py                # SQLite 快照仓库
│   ├── demo.py              # 四套 DEMO 案例
│   ├── prompts.py           # 四个意图的系统/用户提示词
│   ├── models.py            # Pydantic v2 契约
│   ├── config.py            # 环境变量配置
│   ├── demo_content/        # DEMO 结果（HTML / JSON / Markdown）
│   └── static/
│       ├── index.html
│       ├── css/styles.css
│       ├── js/board.js      # 无依赖手绘引擎
│       ├── js/presets.js    # 真实笔迹数据
│       ├── js/renderers.js  # 安全结果渲染器
│       ├── js/app.js        # 工作台交互与 SSE 消费
│       └── vendor/          # 本地 KaTeX / Mermaid
├── tests/                   # pytest：API、SSE、CRUD、清洗、重试
├── scripts/                 # 真实截图脚本
├── docs/screenshots/        # README 截图
├── Dockerfile               # 非 root + HEALTHCHECK
├── docker-compose.yml       # SQLite 持久化卷
├── .env.example
└── README.md
```

<br>

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查、模式、快照数量 |
| `GET` | `/api/config` | 返回安全的公开配置（绝不包含 Key） |
| `POST` | `/api/mode` | 运行时切换 `demo` / `live` |
| `GET` | `/api/presets` | 四个灵感案例 |
| `POST` | `/api/generate` | 非流式生成（调试 / 集成用） |
| `POST` | `/api/generate/stream` | SSE 生成：`meta` / `stage` / `result` / `error` / `done` |
| `GET` | `/api/snapshots` | 快照列表（分页） |
| `POST` | `/api/snapshots` | 手动保存快照 |
| `GET` | `/api/snapshots/{id}` | 快照详情（含结果与 board JSON） |
| `PATCH` | `/api/snapshots/{id}` | 重命名快照 |
| `DELETE` | `/api/snapshots/{id}` | 删除快照 |

完整的交互式文档在 `/docs`，OpenAPI JSON 在 `/openapi.json`。

### SSE 事件示例

```text
event: meta
data: {"request_id":"req_...","mode":"demo","stages":[...]}

event: stage
data: {"stage":"vision","label":"视觉理解","status":"active","progress":32,"elapsed_ms":420}

event: result
data: {"action":"ui","preview_type":"html","metrics":{...},"snapshot_id":"snap_...","payload":{...}}

event: done
data: {"request_id":"req_...","snapshot_id":"snap_...","elapsed_ms":1750}
```

<br>

## 安全设计

- **iframe 隔离**：HTML 原型始终运行在 `sandbox="allow-scripts"` 的 opaque origin 中，无法读取父页面或同源存储。
- **CSP 兜底**：发给 iframe 的 HTML 由服务端移除外部脚本并注入 `default-src 'none'; connect-src 'none'; ...`，杜绝网络外带。
- **严格模型解析**：模型输出必须是一个 JSON object；fence 与前后解释可以清理，但损坏的 JSON 不会被悄悄修补，而是带着校准提示自动重试。
- **Mermaid 严格模式**：`securityLevel: "strict"`、关闭 HTML labels、删除 `click` / JavaScript 指令。
- **KaTeX 不信任**：`trust: false`，不允许模型在公式里注入链接或 HTML。
- **密钥不出服务端**：前端拿不到 `OPENAI_API_KEY`；日志只记录状态码与错误类型。
- **输入限制**：画布图片、缩略图、画布 JSON、输出大小都有上限。
- **本地数据**：快照默认落在 `data/wishboard.db`。删除 `.db` 即可彻底清空留档。

<br>

## 测试

```bash
pytest -q
```

当前测试覆盖：

- 健康检查、公开配置与预设；
- 四种 DEMO 生成的端到端契约；
- SSE `meta` / 四阶段 / `result` / `done` 事件顺序；
- SQLite 快照增删改查与参数校验；
- DEMO / LIVE 模式切换与缺 Key 降级；
- 使用 Mock Transport 验证视觉模型重试、401、坏 JSON、usage 估算；
- 严格 JSON 解析、HTML CSP、沙箱边界、Mermaid/LaTeX 清洗；
- LIVE 模式缺失图片、模型错误事件与“不得归档失败结果”。

```text
54 passed
```

测试完全离线，不需要 API Key。

### 重新生成截图

```bash
python scripts/capture_screenshots.py \
  --base-url http://127.0.0.1:8000 \
  --reset-archive
```

需要本机 Chrome。若浏览器不在默认路径，可加 `--chrome-path`。`--reset-archive` 会删除当前服务中的快照——它只适合本地演示库。

<br>

## 已知边界

- 这是一个**单用户 / 自托管**工具：没有账号系统与租户隔离；公网部署前请加认证。
- DEMO 结果是固定预置内容，用来完整演示流程；它不会偷看你对预设案例做的额外修改。
- 手写识别与图表美化质量取决于你接入的视觉模型；WishBoard 负责输入、结构化、清洗与呈现。
- 前端不使用构建工具，因此没有 TypeScript / JSX；这是刻意换取“克隆后直接运行”的取舍。
- 费用为估算值，请以你的供应商账单为准。

<br>

## English

**WishBoard is a wish-granting whiteboard: sketch on the left, get a usable result on the right.**  
No chat composer, no prompt engineering. The canvas is the prompt.

<img src="docs/screenshots/02-sketch-to-ui.png" alt="WishBoard showing a hand-drawn pricing page on the left and a live interactive prototype on the right" width="100%">

### Why this exists

Physical whiteboards are great for thinking and terrible for keeping anything. Chat interfaces are great for generating text and terrible at making non-textual intent effortless. WishBoard connects a real hand-drawn canvas to four fixed intent actions:

1. **Generate interactive prototype** — sketch → sandboxed, clickable HTML/CSS/JS.
2. **Recognize & solve formula** — handwriting → LaTeX + step-by-step derivation.
3. **Normalize diagram** — rough boxes and arrows → Mermaid → printable SVG/PNG.
4. **Synthesize meeting minutes** — scattered sticky notes → structured Markdown with owners and due dates.

Every successful generation is automatically archived in SQLite with its canvas thumbnail, result, mode and timestamp, so erasing a whiteboard never erases the outcome.

### Quick start

```bash
git clone https://github.com/lkk223/WishBoard.git
cd WishBoard

python3.11 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env               # optional in DEMO mode
uvicorn app.main:app --reload
```

Open <http://127.0.0.1:8000>. The default mode is fully offline.

Docker:

```bash
docker compose up --build
```

The named volume `wishboard-data` persists the SQLite archive. The image runs as a non-root user and ships a health check. If host port 8000 is busy, set `WISHBOARD_PORT` (for example, `WISHBOARD_PORT=8080 docker compose up --build`).

### Demo vs. Live

- **DEMO** (`DEMO_MODE=true`, default): no API key, no outbound requests, four real stroke-based demo boards, simulated four-stage SSE and prebuilt high-quality outputs.
- **LIVE** (`DEMO_MODE=false` or click `LIVE` after configuring a key): exports the canvas to PNG and sends it to any OpenAI-compatible vision endpoint. Responses are strictly parsed, cleaned and retried; generated HTML runs in a CSP-hardened `sandbox` iframe.

Configure LIVE in `.env`:

```env
DEMO_MODE=false
OPENAI_API_KEY=
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
```

Your key never reaches the browser. Do not commit `.env`.

### Architecture

```mermaid
flowchart LR
    B["Canvas + 4 intent buttons"] -->|"PNG + board JSON"| A["FastAPI generation service"]
    A -->|"SSE stages + result"| R["Result workbench"]
    A --> D["DEMO presets (offline)"]
    A -->|"LIVE only"| V["OpenAI-compatible vision model"]
    A --> S[("SQLite snapshots")]
    S <-->|"restore / review / delete"| H["Snapshot archive"]
```

### Highlights

- No chat input anywhere; four visible intent buttons drive the entire product.
- Hand-drawn canvas with pen, highlighter, rectangle, ellipse, arrow, sticky notes, eraser, undo/redo, pan and zoom.
- Touch and trackpad support, designed for iPad-class devices.
- Safe live HTML preview (`sandbox` + restrictive CSP), KaTeX math, Mermaid SVG/PNG export and Markdown meeting documents.
- Server-Sent Events for `capture → vision → compose → render`, with elapsed time, token counts and estimated cost.
- Screenshot pipeline verifies no console errors, page errors, failed requests or outbound traffic.

### Tests

```bash
pytest -q
# 54 passed
```

### Security

See [SECURITY.md](SECURITY.md). WishBoard is single-user and has no authentication; put it behind an authenticating proxy and rate limits before exposing it publicly. The runtime DEMO/LIVE switch means anyone who can reach the UI can use a configured key.

### License

[MIT](LICENSE). Third-party notices and bundled licenses are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

<div align="center">

**Draw a wish. Ship the result.**

如果 WishBoard 让你重新喜欢上“随手画两笔”的感觉，欢迎点一个 Star ⭐

</div>


