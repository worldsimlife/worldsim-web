import { roundInt } from './util.js';

function attitudeLabel(affinity) {
  if (affinity <= -50) return '敌视';
  if (affinity <= -15) return '戒备';
  if (affinity < 15) return '平淡';
  if (affinity < 50) return '亲近';
  return '信赖';
}

/**
 * Project state down to what the API/UI may show. Visible layer only:
 * relationships carry attitude/affinity, tier·deviation·pressure·defense
 * as direct values, impression, the character's own pull, outstanding
 * promises, shared memories, current outfit and carried items; the journey
 * side carries the player's own state. Engine archives, desire-thread
 * assessments and fulfilled promises never leave through here.
 */
export function projectVisibleState(state, seed) {
  const seedCharacters = new Map((seed?.characters ?? []).map((c) => [c.name, c]));
  const openPromises = (state.promises ?? [])
    .filter((p) => p.status === 'open')
    .map((p) => ({ ...p }));

  const characters = Object.entries(state.characters ?? {}).map(([name, c]) => ({
    name,
    identity: seedCharacters.get(name)?.identity ?? '',
    present: !!c.present,
    lastSeenTurn: c.lastSeenTurn ?? 0,
    attitude: attitudeLabel(c.affinity ?? 0),
    affinity: roundInt(c.affinity ?? 0),
    tier: c.tier,
    deviation: roundInt(c.deviation ?? 0),
    pressure: c.pressure,
    defense: c.defense,
    note: c.note ?? '',
    dilemma: c.dilemma ?? '',
    condition: c.condition ?? '',
    outfit: [...(c.outfit ?? [])],
    items: [...(c.items ?? [])],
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
      outfit: [...(state.player.outfit ?? [])],
      inventory: [...(state.player.inventory ?? [])],
      money: roundInt(state.player.money ?? 0),
      stamina: roundInt(state.player.stamina ?? 100),
      reputation: roundInt(state.player.reputation ?? 0),
    },
    present: [...(state.present ?? [])],
    characters,
    promises: openPromises,
    sceneItems: (state.sceneItems ?? [])
      .filter((i) => i.status !== 'gone')
      .map((i) => ({ ...i })),
    conflicts: (state.conflicts ?? []).map((c) => ({
      title: c.title,
      gist: c.gist ?? '',
      involved: [...(c.involved ?? [])],
      lastTurn: c.lastTurn ?? 0,
    })),
    memories: (state.memories ?? []).slice(-20).map((m) => ({
      turn: m.turn,
      text: m.text,
      characters: [...(m.characters ?? [])],
    })),
  };
}
