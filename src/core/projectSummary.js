/* ========================================================================
 * PROJECT EXECUTIVE SUMMARY (Cross-Iteration Metrics & Markdown Export)
 * ======================================================================== */

import { IterationModel } from './iterationModel.js';
import { ProjectLoader } from './projectLoader.js';
import { FeedbackManager } from './feedbackManager.js';
import { PerfLogger } from '../utils/perfLogger.js';

export function buildProjectExecutiveSummary(project, options) {
  const perfTimer = PerfLogger.start('projectSummary.build', {
    projectId: project ? project.id : '',
    iterations: project && Array.isArray(project.iterations) ? project.iterations.length : 0
  });
  const opts = options || {};
  const includeNonMd = Boolean(opts.includeNonMd);
  const iterations = project && Array.isArray(project.iterations) ? project.iterations : [];
  const reviewerSet = new Set();
  const rows = [];
  let totalResolvedAcrossProject = 0;
  let latestCriticalThreads = [];

  for (let i = 0; i < iterations.length; i++) {
    const it = iterations[i];
    const prev = i > 0 ? iterations[i - 1] : null;
    const cmp = ProjectLoader.computeComparison(
      prev ? prev.textMap : {},
      it.textMap || {},
      { includeNonMd, baselineOnly: i === 0 }
    );

    const mgr = FeedbackManager.createManager({ initialAuthor: '' });
    if (it.feedbackJsonEntries && it.feedbackJsonEntries.length > 0) {
      mgr.importFeedbackPayloads(
        it.feedbackJsonEntries.map((e) => ({ filename: e.filename, data: e.rawText }))
      );
    }
    if (i > 0 && prev && prev.feedbackJsonEntries && prev.feedbackJsonEntries.length > 0) {
      mgr.importInheritedBasePayloads(
        prev.feedbackJsonEntries.map((e) => ({ filename: e.filename, data: e.rawText })),
        prev.id
      );
    }

    const roots = mgr.getComments({ onlyRoot: true });
    let openBlockers = 0;
    let openQuestions = 0;
    let openSuggestions = 0;
    let approvals = 0;
    let resolvedCount = 0;
    const iterReviewers = new Set();

    for (let r = 0; r < roots.length; r++) {
      const cm = roots[r];
      if (cm.author) {
        iterReviewers.add(cm.author);
        reviewerSet.add(cm.author);
      }
      if (mgr.isCommentResolved(cm.id)) {
        resolvedCount++;
        totalResolvedAcrossProject++;
      } else if (cm.category === 'blocker') {
        openBlockers++;
      } else if (cm.category === 'question') {
        openQuestions++;
      } else if (cm.category === 'suggestion') {
        openSuggestions++;
      } else if (cm.category === 'approval') {
        approvals++;
      }
    }

    const statusInfo = IterationModel.getIterationStatusInfo(it.meta && it.meta.status);
    rows.push({
      id: it.id,
      number: it.number,
      title: (it.meta && it.meta.title) || it.id,
      status: (it.meta && it.meta.status) || 'in_review',
      statusInfo,
      isLatest: i === iterations.length - 1,
      isBaseline: i === 0,
      docsCount: cmp.stats.totalFiles,
      changedFiles: cmp.stats.changedFiles,
      additions: cmp.stats.totalAdditions,
      deletions: cmp.stats.totalDeletions,
      openBlockers,
      openQuestions,
      openSuggestions,
      approvals,
      resolvedCount,
      totalThreads: roots.length,
      reviewers: Array.from(iterReviewers).sort((a, b) => a.localeCompare(b, 'es')),
      updatedAt: (it.meta && it.meta.updatedAt) || ''
    });

    if (i === iterations.length - 1) {
      latestCriticalThreads = roots
        .filter((cm) => !mgr.isCommentResolved(cm.id) && (cm.category === 'blocker' || cm.category === 'question'))
        .map((cm) => ({
          id: cm.id,
          file: cm.file,
          lineNumber: cm.lineNumber,
          category: cm.category,
          author: cm.author,
          text: cm.text,
          inheritedFrom: cm.inheritedFrom || null
        }));
    }
  }

  const latestRow = rows.length > 0 ? rows[rows.length - 1] : null;
  if (perfTimer) perfTimer.end({ rows: rows.length });
  return {
    generatedAt: new Date().toISOString(),
    projectId: project ? project.id : '',
    projectName: project ? project.name : '',
    projectDescription: project ? project.description || '' : '',
    totals: {
      totalIterations: rows.length,
      latestStatusInfo: latestRow ? latestRow.statusInfo : null,
      latestDocsCount: latestRow ? latestRow.docsCount : 0,
      latestOpenBlockers: latestRow ? latestRow.openBlockers : 0,
      latestOpenQuestions: latestRow ? latestRow.openQuestions : 0,
      totalResolved: totalResolvedAcrossProject,
      uniqueReviewers: Array.from(reviewerSet).sort((a, b) => a.localeCompare(b, 'es'))
    },
    rows,
    latestCriticalThreads
  };
}

export function exportProjectSummaryMarkdown(summary) {
  if (!summary) return '';
  const t = summary.totals;
  const lines = [
    `# Acta Ejecutiva de Proyecto: ${summary.projectName}`,
    ''
  ];
  if (summary.projectDescription) {
    lines.push(`_${summary.projectDescription}_`, '');
  }
  lines.push(
    `**Fecha:** ${String(summary.generatedAt || '').slice(0, 10)}`,
    `**Iteraciones:** ${t.totalIterations}`,
    `**Estado actual:** ${t.latestStatusInfo ? `${t.latestStatusInfo.icon} ${t.latestStatusInfo.label}` : '—'}`,
    `**Participantes:** ${t.uniqueReviewers.length ? t.uniqueReviewers.join(', ') : 'Sin participantes registrados'}`,
    `**Hilos críticos en última iteración:** ${t.latestOpenBlockers} bloqueante(s), ${t.latestOpenQuestions} duda(s)`,
    '',
    '| Iteración | Estado | Docs | Cambios | Bloq. | Dudas | Sug. | Resueltos | Fecha |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'
  );

  summary.rows.forEach((r) => {
    const chg = r.isBaseline ? 'Base' : `${r.changedFiles} (+${r.additions} -${r.deletions})`;
    lines.push(
      `| \`${r.id}\` · ${r.title}${r.isLatest ? ' ★' : ''} | ${r.statusInfo.icon} ${r.statusInfo.label} | ${r.docsCount} | ${chg} | ${r.openBlockers} | ${r.openQuestions} | ${r.openSuggestions} | ${r.resolvedCount} | ${String(r.updatedAt || '').slice(0, 10) || '—'} |`
    );
  });

  if (summary.latestCriticalThreads && summary.latestCriticalThreads.length > 0) {
    lines.push('', '## Puntos críticos abiertos en la última iteración', '');
    summary.latestCriticalThreads.forEach((cm) => {
      const badge = cm.category === 'blocker' ? '🔴 Bloqueante' : '🟣 Duda';
      const loc = cm.lineNumber ? ` (L${cm.lineNumber})` : '';
      const orig = cm.inheritedFrom ? ` · heredado de \`${cm.inheritedFrom}\`` : '';
      lines.push(`- **[${badge}]** \`${cm.file}\`${loc}${orig} — _${cm.author}_: ${cm.text}`);
    });
  }

  return lines.join('\n');
}

export const ProjectSummary = {
  buildProjectExecutiveSummary,
  exportProjectSummaryMarkdown
};
