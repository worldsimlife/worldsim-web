// Defense-in-depth visible-layer filter.
//
// engine.projectVisibleState() is the primary partition; this filter runs on
// every API response payload that derives from state, so an engine field that
// slips into a projection (or a future engine change) still never reaches the
// client. It strips:
//   - engine archives / engine-layer fields
//   - desire-thread assessments (engine-internal)
//   - fulfilled promises (only outstanding promises are user-visible)
// Correction scar/state (engine layer, correction.js) never leaves.
// Relationship autonomy values (tier / deviation) and the tension
// ledger view (six attributes / feeling / guard / trend) are
// user-perceivable by design and are intentionally NOT stripped.

const FORBIDDEN_KEYS = new Set([
  'enginearchive',
  'engine_archive',
  '_engine',
  'engine',
  'enginelayer',
  'engine_layer',
  'authornotes',
  'author_notes',
  'desirethreads',
  'desire_threads',
  'desirethread',
  'desireassessment',
  'desire_assessment',
  'desireevaluations',
  'fulfilledpromises',
  'fulfilled_promises',
  'settlement',
  'rawsettlement',
  'interlocklog',
  'interlock_log',
  'lastinterlockturn',
  'desirethreadupdates',
  'correctionscar',
  'correctionstate',
  'correctionoutcome',
]);

const FULFILLED = new Set([
  'fulfilled', 'done', 'completed', 'complete', 'kept', 'resolved',
  '已兑现', '已完成', '兑现', '完成',
]);

function isFulfilledPromise(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const status = value.status ?? value.state ?? value.状态;
  if (typeof status === 'string' && FULFILLED.has(status.trim().toLowerCase())) return true;
  if (value.fulfilled === true || value.done === true || value.completed === true) return true;
  return false;
}

export function sanitizeVisible(value, keyHint = '') {
  if (Array.isArray(value)) {
    const items = value.map((item) => sanitizeVisible(item));
    // Promise ledgers: drop fulfilled entries wherever they appear.
    if (/promise/i.test(keyHint)) return items.filter((item) => !isFulfilledPromise(item));
    return items;
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(key.toLowerCase())) continue;
      if (key === 'promises' || key === 'promiseLedger' || key === 'promise_ledger') {
        out[key] = sanitizeVisible(val, 'promises');
        continue;
      }
      out[key] = sanitizeVisible(val, key);
    }
    return out;
  }
  return value;
}

/** Deep-scan helper used by tests: list forbidden keys present in a payload. */
export function findForbiddenKeys(value, path = '$', found = []) {
  if (Array.isArray(value)) {
    value.forEach((item, i) => findForbiddenKeys(item, `${path}[${i}]`, found));
  } else if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(key.toLowerCase())) found.push(`${path}.${key}`);
      findForbiddenKeys(val, `${path}.${key}`, found);
    }
  }
  return found;
}
