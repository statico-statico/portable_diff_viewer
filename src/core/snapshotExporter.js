/* ========================================================================
 * SNAPSHOT EXPORTER (Self-Contained HTML Report Builder - Schema v2.0)
 * ======================================================================== */

function escapeJsonForScriptTag(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildSnapshotHtml(shellHtml, snapshotData) {
  const safeJson = escapeJsonForScriptTag(snapshotData);
  let replaced = false;
  const out = String(shellHtml).replace(
    /<script id="embedded-diff-data" type="application\/json">[\s\S]*?<\/script>/i,
    () => {
      replaced = true;
      return `<script id="embedded-diff-data" type="application/json">${safeJson}<` + '/script>';
    }
  );
  if (!replaced) {
    throw new Error('No se encontró la etiqueta #embedded-diff-data en la plantilla HTML.');
  }
  return out;
}

function parseEmbeddedSnapshotFromHtml(htmlString) {
  const m = String(htmlString).match(/<script id="embedded-diff-data" type="application\/json">([\s\S]*?)<\/script>/i);
  if (!m) return null;
  const raw = m[1].trim();
  if (!raw || raw === 'null') return null;
  return JSON.parse(raw);
}

function buildProjectSnapshotPayload({
  project,
  selectedBaseId,
  selectedTargetId,
  includeAllIterations,
  includeComments,
  currentTargetFeedbackJson,
  reportMeta
}) {
  const iterationsSource = includeAllIterations
    ? project.iterations
    : project.iterations.filter((it) => it.id === selectedBaseId || it.id === selectedTargetId);

  const serializedIterations = iterationsSource.map((it) => {
    let feedbackJsonEntries = [];
    if (includeComments) {
      if (it.id === selectedTargetId && currentTargetFeedbackJson) {
        feedbackJsonEntries = [
          {
            filename: 'snapshot_feedback.json',
            rawText: typeof currentTargetFeedbackJson === 'string'
              ? currentTargetFeedbackJson
              : JSON.stringify(currentTargetFeedbackJson)
          }
        ];
      } else {
        feedbackJsonEntries = (it.feedbackJsonEntries || []).map((entry) => ({
          filename: entry.filename,
          rawText: entry.rawText
        }));
      }
    }
    return {
      id: it.id,
      number: it.number,
      meta: it.meta,
      textMap: it.textMap || {},
      assets: it.assets || {},
      feedbackJsonEntries
    };
  });

  return {
    schemaVersion: '2.0',
    generatedAt: new Date().toISOString(),
    reportMeta: {
      title: (reportMeta && reportMeta.title) || project.name || 'Informe de Cambios Documentales',
      note: (reportMeta && reportMeta.note) || ''
    },
    project: {
      id: project.id,
      name: project.name,
      description: project.description || '',
      meta: project.meta || null,
      sharedAssets: project.sharedAssets || {},
      iterations: serializedIterations
    },
    selectedBaseId: selectedBaseId || null,
    selectedTargetId: selectedTargetId || null,
    includeComments: Boolean(includeComments)
  };
}

export const SnapshotExporter = {
  escapeJsonForScriptTag,
  buildSnapshotHtml,
  parseEmbeddedSnapshotFromHtml,
  buildProjectSnapshotPayload
};
