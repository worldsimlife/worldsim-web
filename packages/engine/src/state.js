import {
  DEVIATION_CARRY, normalizeTier, fallbackOptions
} from './constants.js';
import { initialTension, ensureTension, advanceTensionDay } from './tension.js';
import { asStringArray } from './util.js';
import { languageOf } from './language.js';

/**
 * Build the initial journey state from a pack seed.
 *
 * Seed shape (assembled in memory by the server: archive sections from
 * seed.json, .pack from pack.json, .pack.theme from theme.json):
 *   { pack: { id, name, reception: { character, initialScene, ... }, theme },
 *     settingPublic,
 *     characters: [{ name, identity, tier, publicArchive, engineArchive }],
 *     regions:    [{ name, publicArchive, engineArchive }],
 *     interlocks: [{ id, timeOfDay, location, characters, description, public }] }
 *
 * opts: { playerName, identity, outfit, inventory, money, stamina, reputation,
 *         phase, day, timeOfDay, location, sceneTitle }
 *
 * The returned state follows the documented contract, plus two additive
 * fields the server/UI need every turn: `options` (always exactly 3) and
 * `lastNarration`.
 */
export function createInitialState(seed, opts = {}) {
  const pack = seed?.pack ?? {};
  const reception = pack.reception ?? null;
  const phase = opts.phase ?? (reception ? 'reception' : 'journey');
  const receptionCharacter = reception?.character ?? null;

  const characters = {};
  for (const c of seed?.characters ?? []) {
    if (!c?.name) continue;
    characters[c.name] = {
      // Characters with no tier in the archive keep tier null — they
      // never enter the autonomy ladder, deviation or day-reset
      // settlement. Packs that declare no ladder have no tiered
      // characters at all.
      tier: normalizeTier(c.tier),
      deviation: 0,
      // Six-attribute tension ledger + guard (tension.js); excluded
      // characters are stripped by ensureTension below.
      ...initialTension(seed, c.name),
      affinity: 0,
      note: '',
      dilemma: '',
      outfit: asStringArray(c.outfit),
      items: asStringArray(c.items),
      present: phase === 'reception' && c.name === receptionCharacter,
      lastSeenTurn: 0,
      condition: '',
    };
  }

  ensureTension({ characters }, seed);

  const location =
    opts.location ??
    reception?.initialScene?.location ??
    reception?.location ??
    reception?.initialScene ??
    seed?.regions?.[0]?.name ??
    '';

  return {
    packId: pack.id ?? opts.packId ?? '',
    phase,
    day: opts.day ?? 1,
    timeOfDay: opts.timeOfDay ?? reception?.initialScene?.timeOfDay ?? reception?.timeOfDay ?? 'morning',
    location: typeof location === 'string' ? location : '',
    sceneTitle:
      opts.sceneTitle ??
      reception?.initialScene?.title ??
      reception?.sceneTitle ??
      '',
    turn: 0,
    player: {
      name: opts.playerName ?? opts.name ?? 'Guest',
      identity: opts.identity ?? '',
      outfit: asStringArray(opts.outfit),
      inventory: asStringArray(opts.inventory),
      money: opts.money ?? 0,
      stamina: opts.stamina ?? 100,
      reputation: opts.reputation ?? 0,
    },
    characters,
    present: Object.keys(characters).filter((n) => characters[n].present),
    promises: [],
    // Close-up character chat history, keyed by character name; lives in
    // journey state so saves fork with it (see chat.js).
    chat: {},
    sceneItems: [],
    memories: [],
    // Residual memory ledger, keyed by character name (see residue.js);
    // lives in journey state so fork snapshots carry it.
    residue: {},
    desireThreads: [],
    // Conflict lines seed from the pack's story architecture (upstream
    // CONFLICTS_SEED); gist stays empty until the line surfaces to the
    // player, detail is the engine-side ledger line.
    conflicts: (seed?.conflicts ?? []).map((c) => ({
      code: c.code ?? null,
      title: c.title,
      gist: '',
      detail: c.detail ?? '',
      heat: c.heat ?? 0,
      involved: [...(c.involved ?? [])],
      lastTurn: 0,
    })),
    storylines: (seed?.storylines ?? []).map((l) => ({
      title: l.title, beat: l.beat ?? '', question: l.question ?? '',
    })),
    // Pressure ledger: a genuine player dilemma needs a natural causal
    // chain and at least 6 turns since the last one (opening never).
    pressureLedger: { lastPlayerDilemmaTurn: -100 },
    // Last turns' narration tail, fed back for continuity (the original
    // space feeds the last 1-2 turns, capped).
    recentTurns: [],
    interlockLog: {},
    lastInterlockTurn: null,
    options: [...fallbackOptions(languageOf(seed)).slice(0, 3)],
    // Chat seq counter + the seq the current options cover (options.js).
    chatSeq: 0,
    optionsChatSeq: 0,
    lastNarration: '',
  };
}

/**
 * Roll the world over to the next day. Returns a new state; input untouched.
 *
 * Per character: tier never falls; deviation is discounted by tier
 * （脚本×0、漂移×0.3、觉醒×0.7、变质×1); the tension ledger falls back
 * per tier （脚本 full reset, 漂移 residue, 觉醒/变质 carry) while
 * non-looping characters only decay/repair (tension.js).
 * seed (optional) carries pack tension overrides / chat.exclude.
 *
 * opts.timeOfDay overrides the morning the new day starts at.
 */
export function advanceDay(state, opts = {}, seed = null) {
  const next = structuredClone(state);
  // Journeys predating the residue ledger gain an empty one; nothing
  // is backfilled — residue starts at the next cross-day settlement.
  if (!next.residue || typeof next.residue !== 'object') next.residue = {};
  ensureTension(next, seed);
  const endingDay = next.day ?? 1;
  next.day = endingDay + 1;
  next.timeOfDay =
    opts.timeOfDay ??
    (/[\u4e00-\u9fff]/.test(next.timeOfDay ?? '') ? '清晨' : 'morning');

  for (const [name, c] of Object.entries(next.characters ?? {})) {
    const tier = normalizeTier(c.tier);
    if (tier) {
      c.tier = tier;
      c.deviation = Math.round((c.deviation ?? 0) * (DEVIATION_CARRY[tier] ?? 0));
      if (tier === '脚本') {
        // Wakes to a normal day: yesterday's existential pull and
        // impression of the guest do not carry over (ledgers keep the
        // record; feeding is gated separately in tier.js).
        c.dilemma = '';
        c.note = '';
      }
    }
    // Tension ledger: loop tiers fall back per tier （脚本 full reset,
    // 漂移 residue caps, 觉醒/变质 carry), non-looping characters only
    // decay/repair. See tension.js advanceTensionDay.
    advanceTensionDay(next, seed, name, c, endingDay);
  }
  return next;
}
