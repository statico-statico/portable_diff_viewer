import React from 'react';
import { createRoot } from 'react-dom/client';

import './styles/tokens.css';
import './styles/primitives.css';
import './styles/landing.css';
import './styles/workspace.css';
import './styles/diff.css';
import './styles/comments.css';
import './styles/modals.css';

import { DiffEngine } from './core/diffEngine.js';
import { MarkdownVisualDiff } from './core/markdownVisualDiff.js';
import { IterationModel } from './core/iterationModel.js';
import { ProjectLoader } from './core/projectLoader.js';
import { ProjectSummary } from './core/projectSummary.js';
import { FeedbackManager } from './core/feedbackManager.js';
import { CommentRelocator } from './core/commentRelocator.js';
import { SnapshotExporter } from './core/snapshotExporter.js';
import { AutoRefreshController } from './core/autoRefreshController.js';
import { installPerfGlobal } from './utils/perfLogger.js';
import App from './App.jsx';

installPerfGlobal();

// Capture clean HTML shell BEFORE React mounts or mutates DOM
let initialShellHtml = '';
if (typeof document !== 'undefined' && document.documentElement) {
  let raw = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;
  raw = raw.replace(/\sdata-theme="[^"]*"/gi, '');
  raw = raw.replace(
    /<div id="root">[\s\S]*?<\/div>/i,
    '<div id="root"></div>'
  );
  raw = raw.replace(
    /<script id="embedded-diff-data" type="application\/json">[\s\S]*?<\/script>/i,
    () => '<script id="embedded-diff-data" type="application/json">null<' + '/script>'
  );
  initialShellHtml = raw;
}

const rootObj = typeof window !== 'undefined' ? window : globalThis;
rootObj.__INITIAL_SHELL_HTML__ = initialShellHtml;
rootObj.__COMPARADOR_API__ = {
  VERSION: '2.0.0',
  DiffEngine,
  MarkdownVisualDiff,
  IterationModel,
  ProjectLoader,
  ProjectSummary,
  FeedbackManager,
  CommentRelocator,
  SnapshotExporter,
  AutoRefreshController,
  getInitialShellHtml: () => initialShellHtml
};

const mountEl = document.getElementById('root');
if (mountEl) {
  createRoot(mountEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
