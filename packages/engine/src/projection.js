import { roundInt } from './util.js';
import { ledgerOf } from './items.js';
import { ensureTension, tensionView } from './tension.js';
import { autonomyTiersEnabled } from './constants.js';

function attitudeLabel(affinity) {
  if (affinity <= -50) return '敌视';
  if (affinity <= -15) return '戒备';
  if (affinity < 15) return '平淡';
  if (affinity < 50) return '亲近';
  return '信赖';
}

/**
 * Project state down to what the API/UI may show. Visible layer only:
 * relationships carry attitude/affinity, tier·deviation, the tension
 * ledger view (six attributes + feeling + guard + trend arrows, null
 * for characters outside the account), impression, the character's
 * own pull, outstanding
 * promises, shared memories, current outfit and carried items; the journey
 * side carries the player's own state. Engine archives, desire-thread
 * assessments and fulfilled promises never leave through here.
 */
export function projectVisibleState(state, seed) {
  ensureTension(state, seed);
  const seedCharacters = new Map((seed?.characters ?? []).map((c) => [c.name, c]));
  const openPromises = (state.promises ?? [])
    .filter((p) => p.status === 'open')
    .map((p) => ({ ...p }));

  const ledger = ledgerOf(state).filter((i) => i.status !== 'gone');
  const pick = (holder, worn) => ledger
    .filter((i) => i.holder === holder && !!i.worn === worn)
    .map((i) => i.name);

  const characters = Object.entries(state.characters ?? {}).map(([name, c]) => ({
    name,
    identity: seedCharacters.get(name)?.identity ?? '',
    present: !!c.present,
    lastSeenTurn: c.lastSeenTurn ?? 0,
    attitude: attitudeLabel(c.affinity ?? 0),
    affinity: roundInt(c.affinity ?? 0),
    tier: autonomyTiersEnabled(seed) ? c.tier : null,
    deviation: autonomyTiersEnabled(seed) ? roundInt(c.deviation ?? 0) : 0,
    tension: tensionView(c),
    note: c.note ?? '',
    dilemma: c.dilemma ?? '',
    condition: c.condition ?? '',
    outfit: pick(name, true),
    items: pick(name, false),
    promises: openPromises.filter((p) => p.from === name || p.to === name),
    memories: (state.memories ?? [])
      .filter((m) => (m.characters ?? []).includes(name))
      .slice(-10)
      .map((m) => ({ turn: m.turn, text: m.text })),
  }));

  return {
    packId: state.packId,
    phase: state.phase,
    day: state.day,
    timeOfDay: state.timeOfDay,
    location: state.location,
    sceneTitle: state.sceneTitle,
    turn: state.turn,
    options: [...(state.options ?? [])],
    lastNarration: state.lastNarration ?? '',
    player: {
      name: state.player.name,
      identity: state.player.identity,
      outfit: pick(state.player.name, true),
      inventory: pick(state.player.name, false),
      money: roundInt(state.player.money ?? 0),
      stamina: roundInt(state.player.stamina ?? 100),
      reputation: roundInt(state.player.reputation ?? 0),
    },
    present: [...(state.present ?? [])],
    characters,
    promises: openPromises,
    sceneItems: ledger.filter((i) => !i.holder).map((i) => ({ ...i })),
    conflicts: [...new Map([...(state.conflicts ?? [])].reverse().map((c) => [
      String(c.title ?? '').replace(/^\s*[A-Za-z]{1,4}-\d+\s*/, '').replace(/[《》〈〉\s]/g, ''),
      {
        title: String(c.title ?? '').replace(/^\s*[A-Za-z]{1,4}-\d+\s*/, '').replace(/^[《〈\s]+|[》〉\s]+$/g, ''),
        gist: c.gist ?? '',
        involved: [...(c.involved ?? [])],
        lastTurn: c.lastTurn ?? 0,
      },
     ])).values()].reverse(),
    memories: (state.memories ?? []).slice(-20).map((m) => ({
      turn: m.turn,
      text: m.text,
      characters: [...(m.characters ?? [])],
    })),
  };
}
