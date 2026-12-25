import { INTERLOCK_COOLDOWN_TURNS, PRIVATE_LOCATION_MARKERS } from './constants.js';
import { timeCovers, locationMatches, clockMinutes } from './util.js';

function isPrivateLocation(state, seed, node) {
  // node.public === false only means the timetable is an engine-side
  // coordination index the characters do not foresee — it is NOT a private
  // place. (Treating it as private suppressed every westworld interlock.)
  if (node.private === true) return true;
  const declared = seed?.pack?.privateLocations;
  if (Array.isArray(declared) && declared.includes(state.location)) return true;
  const loc = String(state.location ?? '').toLowerCase();
  return PRIVATE_LOCATION_MARKERS.some((m) => loc.includes(m));
}

/**
 * Interlock nodes due right now: deterministic on timeOfDay × location,
 * public places only, a 4-turn cooldown after the last firing, and each
 * node at most once per day. Reception is its own plot scene, so interlocks
 * only fire during the journey. Pure: does not mutate state; the caller
 * (applySettlement) logs the firing.
 *
 * Time matching understands timetable ranges ("09:30-11:00") against both
 * clock times and phase labels （上午/黄昏/...); location matching is loose
 * (canonical region name inside prose location) and a null node location
 * means the table did not pin a place. 触发式 nodes never fire on the
 * clock.
 *
 * Returned nodes are copies; their `characters` should be brought into
 * focus for the turn (buildPrompt does this).
 */
export function dueInterlocks(state, seed) {
  if (!state || state.phase !== 'journey') return [];
  if (
    state.lastInterlockTurn != null &&
    state.turn - state.lastInterlockTurn < INTERLOCK_COOLDOWN_TURNS
  ) {
    return [];
  }
  const log = state.interlockLog ?? {};
  return (seed?.interlocks ?? [])
    .filter(
      (node) =>
        node &&
        timeCovers(node.timeOfDay, state.timeOfDay) &&
        locationMatches(node.location, state.location) &&
        log[node.id] !== state.day &&
        !isPrivateLocation(state, seed, node),
    )
    .map((node) => ({ ...node, characters: [...(node.characters ?? [])] }))
    .sort((a, b) =>
      (clockMinutes(String(a.timeOfDay).split('-')[0]) ?? 9999) -
        (clockMinutes(String(b.timeOfDay).split('-')[0]) ?? 9999) ||
      String(a.id).localeCompare(String(b.id)))
    // One world beat per turn: a coarse phase label can overlap several
    // timetable ranges; the earliest node surfaces, the rest wait for a
    // later turn (cooldown + once-per-day still apply).
    .slice(0, 1);
}
