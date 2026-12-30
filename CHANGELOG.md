# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.1.0] - markdown-it parser and collapsible navigation - 2026-12-30

### Added
- **CommonMark/GFM parser powered by `markdown-it`**: unified AST parsing aligned with `vcxOpenOrq v2` (`markdown-it-py 4.2.0`)
    - Dedicated shared parser instance in `src/core/markdownAst.js` configured with `commonmark`, `html: false`, `table`, and `strikethrough`
    - Normalized 1-based `startLine`/`endLine` ranges from `token.map` with YAML frontmatter offset, variable fences, `math` blocks, corporate alerts (`[!NOTE]` to `[!CAUTION]`) on parsed `blockquote` tokens, nested emphasis, and task checkboxes in `src/core/markdownVisualDiff.js`
    - Safe allowlisted reconstruction of `<img>` tags (`src`, `alt`, `title`, `width`, `height`) through `resolveImageSrc()`, keeping raw HTML and inline event handlers (`on*`) escaped as inert text
    - 9 focused CommonMark/GFM parity tests plus safe `<img>` reconstruction tests in `tests/comparador.test.mjs`
- **Collapsible navigation and sticky outline**: improved reading space for smaller screens
    - Collapsible left files sidebar (`src/components/Sidebar.jsx`) with inline collapse button and vertical reopen rail (`Archivos`)
    - Sticky collapsible document TOC column (`src/components/VisualMarkdownView.jsx`) with vertical reopen rail (`Índice`), `localStorage` persistence, and responsive stacking on narrow viewports
    - E2E coverage in `tests/e2e.test.mjs` verifying sticky visibility while scrolling and collapse/reopen behavior
- **Self-contained Markdown comparator (v2.0 baseline)**: single-file React + CSS3 web app built by Vite into `comparador.html` with no CDN or runtime network dependencies
    - Visual Markdown diff, side-by-side (`SplitDiffView`), and unified (`UnifiedDiffView`) views with linear-space Myers diff and canonical delete-before-insert ordering in `src/core/diffEngine.js`
    - Multi-project and multi-iteration workspace loader (`src/core/projectLoader.js`, `src/core/iterationModel.js`), quick 1-file/2-file modes, rename detection, and self-contained HTML snapshot export (`src/core/snapshotExporter.js`)
- **Multi-round review and comment workflow**: full feedback lifecycle with local persistence and auto-refresh
    - Inline threads, quote anchoring, suggested changes, resolutions, comment relocation across iterations (`src/core/commentRelocator.js`), carry-over metadata, and draft recovery (`src/core/feedbackManager.js`)
    - Approval gate modal, executive project summary (`src/core/projectSummary.js`), global content search, keyboard shortcuts modal, interactive curtain/opacity image comparator, and directory auto-refresh (`src/core/autoRefreshController.js`)
- **AI review integration and security hardening**: deterministic tooling and defensive controls
    - Provenance tracking (`origin`/`round`), Unified Diff and CriticMarkup exports, local MCP server (`review_round_mcp.py`), and `review_round_helper.py` CLI including `release-iteration` and feedback re-anchoring
    - Mitigations for CSV formula injection (CWE-1236), XSS (CWE-79), Myers memory DoS (CWE-400), command injection, and path/symlink traversal
- **Performance optimizations and documentation**: scalable loading and automated verification
    - Dice rename pre-filtering, unchanged-file short-circuit, parallel directory scanning with lazy image assets, showcase fixtures under `proyectos/`, and `docs/` guides
    - Unit, Python, and Playwright E2E test suites (`tests/comparador.test.mjs`, `tests/test_review_round_helper.py`, `tests/e2e.test.mjs`)

[//]: # (changelog-last-registered: bf13631d38661f0af548a6ea2f2b38ce6b0ae083)
