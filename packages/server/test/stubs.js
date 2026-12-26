// Minimal contract stubs, used ONLY when the real packages/engine,
// packages/llm or packs/westworld are not present yet (parallel development).
// stubSeed is written to disk as a legacy seed.json (archive sections plus
// a copied .pack section); loadSeed assembly must let the pack.json /
// theme.json bodies written beside it win over that copy.
// They implement the agreed interfaces just enough to exercise server logic:
// persistence, visible-layer filtering, saves, pending idempotency/recovery.
// The stub projection deliberately leaks engine fields so the smoke test
// proves the server-side sanitizer strips them.

export const stubSeed = {
  pack: {
    id: 'westworld',
    name: '西部世界',
    reception: { character: 'Angela', greeting: '欢迎来到西部世界。' },
    theme: 'westworld',
  },
  settingPublic: '一座接待大厅。',
  characters: [
    {
      name: 'Angela',
      identity: '接待员',
      tier: 1,
      publicArchive: 'PUBLIC_ARCHIVE_MARKER',
      engineArchive: 'ENGINE_ARCHIVE_SECRET',
    },
  ],
  regions: [],
  interlocks: [],
};

export const stubEngine = {
  SETTLEMENT_SCHEMA: { type: 'object' },
  createInitialState(seed, opts = {}) {
    return {
      packId: seed.pack.id,
      phase: 'reception',
      day: 1,
      timeOfDay: 'morning',
      location: 'Welcome Center',
      sceneTitle: '接待大厅',
      turn: 0,
      player: {
        name: opts.playerName ?? 'Guest',
        identity: '客人',
        outfit: '便装',
        inventory: [],
        money: 100,
        stamina: 10,
        reputation: 0,
      },
      characters: {
        Angela: {
          name: 'Angela',
          identity: '接待员',
          attitude: '温和',
          affinity: 0,
          tier: 1,
          deviation: 0,
          pressure: 0,
          defense: 0,
          impression: '新客人',
          outfit: '白色长裙',
          inventory: [],
          engineArchive: 'ENGINE_ARCHIVE_SECRET',
        },
      },
      present: ['Angela'],
      promises: [
        { text: '已经兑现的承诺', status: 'fulfilled' },
        { text: '尚未兑现的承诺', status: 'open' },
      ],
      sceneItems: [],
      memories: [],
      desireThreads: [{ assessment: 'DESIRE_SECRET' }],
    };
  },
  buildPrompt(state, seed, playerAction) {
    return [
      { role: 'system', content: 'stub' },
      { role: 'user', content: playerAction },
    ];
  },
  applySettlement(state, settlement) {
    const next = structuredClone(state);
    next.turn = (next.turn ?? 0) + 1;
    if (next.turn >= 2) {
      next.phase = 'journey';
      next.location = 'Sweetwater';
      next.sceneTitle = '进镇';
      next.timeOfDay = 'day';
    }
    return { state: next, applied: ['turn'], rejected: [] };
  },
  projectVisibleState(state) {
    // Deliberately leaky: server sanitizer must strip engineArchive,
    // desireThreads and fulfilled promises from the response.
    return structuredClone(state);
  },
  dueInterlocks() {
    return [];
  },
  advanceDay(state) {
    const next = structuredClone(state);
    next.day = (next.day ?? 1) + 1;
    next.timeOfDay = 'morning';
    return next;
  },
};

export const stubLLM = {
  provider: 'mock',
  model: 'stub',
  async complete(messages) {
    const action = messages[messages.length - 1]?.content ?? '';
    return {
      narration: `你做了：${action}。大厅里很安静。`,
      options: ['环顾四周', '与 Angela 交谈', '继续前行'],
    };
  },
};
