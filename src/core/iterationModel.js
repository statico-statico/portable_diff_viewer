/* ========================================================================
 * ITERATION MODEL (Statuses, Folder Parsing, Sorting, Defaults, Metadata)
 * ======================================================================== */

export const ITERATION_STATUSES = {
  draft: {
    key: 'draft',
    label: 'Borrador',
    icon: '✏️',
    tone: 'neutral',
    description: 'En preparación o edición'
  },
  in_review: {
    key: 'in_review',
    label: 'En revisión',
    icon: '🔍',
    tone: 'info',
    description: 'Abierta para feedback del equipo'
  },
  changes_requested: {
    key: 'changes_requested',
    label: 'Cambios solicitados',
    icon: '🟠',
    tone: 'warning',
    description: 'Requiere correcciones en una nueva iteración'
  },
  approved: {
    key: 'approved',
    label: 'Aprobada',
    icon: '✅',
    tone: 'success',
    description: 'Validada por negocio'
  },
  archived: {
    key: 'archived',
    label: 'Archivada',
    icon: '📦',
    tone: 'muted',
    description: 'Iteración cerrada / histórica'
  }
};

export const ITERATION_STATUS_ORDER = [
  'draft',
  'in_review',
  'changes_requested',
  'approved',
  'archived'
];

function stripAccentsLower(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function isValidIterationStatus(status) {
  return typeof status === 'string' && Object.prototype.hasOwnProperty.call(ITERATION_STATUSES, status);
}

export function getIterationStatusInfo(status) {
  return isValidIterationStatus(status) ? ITERATION_STATUSES[status] : ITERATION_STATUSES.in_review;
}

export function parseIterationFolderName(folderName) {
  const raw = String(folderName || '').trim();
  if (!raw) return null;
  const norm = stripAccentsLower(raw);
  const m = norm.match(/^(?:iteracion|iteration|iter|ronda|round|v)[_\-\s]?(\d+)(?:[_\-\s]+(.+))?$/i);
  if (!m) return null;
  return {
    number: Number(m[1]),
    suffix: m[2] || '',
    folderName: raw
  };
}

export function sortIterations(list) {
  return (list || []).slice().sort((a, b) => {
    const numA = typeof a.number === 'number' ? a.number : (a.meta && a.meta.number) || 0;
    const numB = typeof b.number === 'number' ? b.number : (b.meta && b.meta.number) || 0;
    if (numA !== numB) return numA - numB;
    const nameA = String(a.id || a.folderName || '');
    const nameB = String(b.id || b.folderName || '');
    return nameA.localeCompare(nameB, 'es');
  });
}

export function normalizeIterationMeta(rawJson, folderName, number) {
  let parsed = null;
  if (typeof rawJson === 'string') {
    try {
      parsed = JSON.parse(rawJson.replace(/^\uFEFF/, ''));
    } catch {
      parsed = null;
    }
  } else if (rawJson && typeof rawJson === 'object') {
    parsed = rawJson;
  }
  const obj = parsed && typeof parsed === 'object' ? parsed : {};
  const parsedNum = Number(obj.number);
  const finalNum = Number.isFinite(parsedNum) && parsedNum > 0 ? parsedNum : (number || 1);
  const status = isValidIterationStatus(obj.status) ? obj.status : 'in_review';
  const defaultTitle = `Iteración ${finalNum}`;

  return {
    schemaVersion: '2.0',
    id: String(obj.id || folderName || `iteracion_${finalNum}`),
    number: finalNum,
    title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : defaultTitle,
    status,
    description: typeof obj.description === 'string' ? obj.description : '',
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : '',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : ''
  };
}

export function serializeIterationMeta(meta, updatedBy) {
  const normalized = normalizeIterationMeta(meta, meta && meta.id, meta && meta.number);
  const now = new Date().toISOString();
  return {
    schemaVersion: '2.0',
    id: normalized.id,
    number: normalized.number,
    title: normalized.title,
    status: normalized.status,
    description: normalized.description,
    createdAt: normalized.createdAt || now,
    updatedAt: now,
    updatedBy: String(updatedBy || normalized.updatedBy || 'Anónimo').trim() || 'Anónimo'
  };
}

export function getDefaultComparisonPair(iterations) {
  const sorted = sortIterations(iterations);
  if (sorted.length === 0) {
    return { baseId: null, targetId: null };
  }
  if (sorted.length === 1) {
    return { baseId: null, targetId: sorted[0].id };
  }
  return {
    baseId: sorted[sorted.length - 2].id,
    targetId: sorted[sorted.length - 1].id
  };
}

export function getDefaultBaseForTarget(iterations, targetId) {
  const sorted = sortIterations(iterations);
  const idx = sorted.findIndex((it) => it.id === targetId);
  if (idx > 0) return sorted[idx - 1].id;
  return null;
}

export const IterationModel = {
  ITERATION_STATUSES,
  ITERATION_STATUS_ORDER,
  isValidIterationStatus,
  getIterationStatusInfo,
  parseIterationFolderName,
  sortIterations,
  normalizeIterationMeta,
  serializeIterationMeta,
  getDefaultComparisonPair,
  getDefaultBaseForTarget
};
