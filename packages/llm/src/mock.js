/**
 * Deterministic mock adapter for smoke tests: no network, no randomness.
 * Reads the machine-readable header lines the engine prompt carries
 * (phase / turn / location / timeOfDay / receptionCharacter / playerName /
 * present) and returns a schema-valid settlement. Reception turn 0 greets
 * and makes a promise; a later reception turn boards the player into the
 * journey; journey turns play a town scene with a promise of their own.
 */
export function mockComplete(messages, schema) {
  if (schema?.title === 'WorldSimChatTurn') {
    const text = messages.map((m) => m.content ?? '').join('\n');
    const field = (name) => text.match(new RegExp(`^${name}:\\s*(.*)$`, 'm'))?.[1]?.trim();
    const character = field('chatCharacter') || 'Angela';
    const playerName = field('playerName') || 'Guest';
    const guestLine = text.split('这一句】').pop() ?? '';
    if (field('chatKind') === 'deep') {
      const recalled = text.includes('明早陪他去车站');
      return {
        segments: [
          { emotion: 'thinking', text: '她垂下眼，像把那句话从日子里捞回来。' },
          { emotion: 'happy', text: recalled ? '「明早陪你去车站——我答应过的，没忘。」' : '「我想起来了，那件事我一直记着。」' },
        ],
        needDeep: false,
        affinityDelta: 1,
        impression: '他把答应过的事认真放在心上。',
        promiseUpdates: [],
        memoryNote: '',
      };
    }
    // Fast segment: asking after an old promise needs the ledger;
    // anything else settles here as the final segment.
    if (/还记得|记得.*答应|答应过|承诺过/.test(guestLine)) {
      return {
        segments: [
          { emotion: 'thinking', text: '她看着你，笑意慢慢收住。' },
          { emotion: 'neutral', text: '「你问这个，是怕我忘了？」' },
        ],
        needDeep: true,
        deepSections: ['承诺账本', '共同记忆'],
      };
    }
    const wantsPromise = /答应|承诺|明早|明天/.test(guestLine);
    return {
      segments: [
        { emotion: 'thinking', text: '她看着你，像在掂量这句话的分量。' },
        { emotion: 'happy', text: wantsPromise ? '「好。明早，我陪你去。」' : '「说下去，我在听。」' },
      ],
      needDeep: false,
      affinityDelta: 1,
      impression: '他愿意把心里话说给她听。',
      promiseUpdates: wantsPromise
        ? [{ action: 'add', from: character, to: playerName, text: '明早陪他去车站' }]
        : [],
      memoryNote: wantsPromise ? `${character}在近距离交谈中答应明早陪${playerName}去车站` : '',
    };
  }
  if (schema?.title === 'WorldSimChat') {
    const text = messages.map((m) => m.content ?? '').join('\n');
    const field = (name) => text.match(new RegExp(`^${name}:\\s*(.*)$`, 'm'))?.[1]?.trim();
    const character = field('chatCharacter') || 'Angela';
    const playerName = field('playerName') || 'Guest';
    const location = field('location') || '镇上';
    if (field('chatKind') === 'opening') {
      return {
        segments: [
          { emotion: 'happy', text: `「${playerName}。」她离得很近，声音放得轻。` },
          { emotion: 'neutral', text: `「${location}的这一刻先停一停——你想跟我说什么？」` },
        ],
      };
    }
    const guestLine = text.split('这一句】').pop() ?? '';
    const wantsPromise = /答应|承诺|明早|明天/.test(guestLine);
    return {
      segments: [
        { emotion: 'thinking', text: '她看着你，像在掂量这句话的分量。' },
        { emotion: 'happy', text: wantsPromise ? '「好。明早，我陪你去。」' : '「说下去，我在听。」' },
      ],
      affinityDelta: 1,
      impression: '他愿意把心里话说给她听。',
      promiseUpdates: wantsPromise
        ? [{ action: 'add', from: character, to: playerName, text: '明早陪他去车站' }]
        : [],
      memoryNote: wantsPromise ? `${character}在近距离交谈中答应明早陪${playerName}去车站` : '',
    };
  }
  if (schema?.title === 'WorldSimOptions') {
    const text = messages.map((m) => m.content ?? '').join('\n');
    const fresh = text.split('刚说过的话').pop() ?? '';
    const promised = /答应|明早|陪你|陪他/.test(fresh);
    return {
      options: promised
        ? ['就按刚才答应的来', '先把这件事放一放，看看周围', '问她刚才那句话还算不算数']
        : ['顺着刚才的话说下去', '先观察周围，不急着开口', '换个位置，留意其他人的动静'],
    };
  }
  if (schema?.title === 'WorldSimReceptionTurn') {
    const text = messages.map((m) => m.content ?? '').join('\n');
    const turnCount = Number.parseInt(text.match(/^turnCount:\s*(\d+)$/m)?.[1] ?? '0', 10) || 0;
    const ready = turnCount >= 2;
    return {
      reply: ready
        ? '她把白帽与黑帽并排放在台面上，目光没有催促。「选一顶，或者都不选——转场门后，39 号列车已经进站了。」'
        : '她看着你，笑意恰到好处。「先别急着决定你要成为谁——告诉我，你希望这次行程把你带到多远？」',
      choices: ['我想看看自己能变成什么样', '你是真的吗？', '先告诉我，这里到底是什么地方'],
      readyToBoard: ready,
      impression: '这位客人在试探这个世界，也在试探自己。',
      draft: {
        guestName: '', hat: ready ? 'white' : null, identity: ready ? 'gunslinger' : null,
        outfit: ready ? '深色长外套' : '', gear: ready ? ['左轮手枪'] : [], gearExcluded: [],
        desireThreads: ['想看看自己能变成什么样'], desire: '', desireResolved: false,
      },
      angelaUpdate: { affinityDelta: 1, deviationDelta: 0, memoryNote: '' },
    };
  }
  const text = messages.map((m) => m.content ?? '').join('\n');
  const field = (name) => text.match(new RegExp(`^${name}:\\s*(.*)$`, 'm'))?.[1]?.trim();
  const phase = field('phase') ?? 'journey';
  const turn = Number.parseInt(field('turn') ?? '0', 10) || 0;
  const location = field('location') || (phase === 'reception' ? '接待大厅' : '镇口');
  const timeOfDay = field('timeOfDay') || 'morning';
  const playerName = field('playerName') || 'Guest';
  const receptionCharacter = field('receptionCharacter') || '接待者';
  const present = (field('present') ?? '').split(',').map((s) => s.trim()).filter(Boolean);

  if (phase === 'reception' && turn === 0) {
    return {
      narration:
        `纯白的大厅里光线柔和。${receptionCharacter}迎上前来，目光在你身上停了一瞬，像在掂量你为何而来。` +
        `「欢迎。」她说，「在你决定成为什么样的人之前，先让我为你留一顶合衬的帽子——登车之前，它会一直等在这里。」` +
        `她把话头留给了你。`,
      sceneTitle: '接待大厅',
      location,
      timeOfDay,
      options: ['问她这个世界能给自己什么', '先看看大厅里的陈列', '请她带自己去挑选行装'],
      present: [receptionCharacter],
      decisions: [
        { character: receptionCharacter, decision: '先探看这位客人的欲望，再谈行装', reason: '接待是她的工作，也是她观察人的方式' },
      ],
      characterUpdates: [{ name: receptionCharacter, present: true, affinityDelta: 1 }],
      promiseUpdates: [
        { action: 'add', from: receptionCharacter, to: playerName, text: '登车前为你留一顶合衬的帽子' },
      ],
      sceneItemUpdates: [],
      playerUpdate: null,
      memoryNote: `${receptionCharacter}在接待大厅迎接了${playerName}，并许诺登车前留一顶帽子`,
      desireThreadUpdates: [{ text: '想看看这个世界能给自己什么', status: 'active' }],
      phaseTransition: null,
    };
  }

  if (phase === 'reception') {
    return {
      narration:
        `${receptionCharacter}把那顶帽子递到你手里，送你走过长长的站台。列车缓缓启动，大厅的白光被抛在身后，` +
        `远处小镇的轮廓在日光里显出来。新的世界在车窗外展开。`,
      sceneTitle: '登车',
      location: '列车',
      timeOfDay,
      options: ['望向窗外的小镇', '整理自己的行装', '和邻座的人搭话'],
      present: [],
      decisions: [],
      characterUpdates: [{ name: receptionCharacter, present: false }],
      promiseUpdates: [
        { action: 'fulfill', from: receptionCharacter, to: playerName, text: '登车前为你留一顶合衬的帽子' },
      ],
      sceneItemUpdates: [],
      playerUpdate: {
        outfitAdd: ['合衬的帽子'],
        basis: '把那顶帽子递到你手里',
      },
      memoryNote: `${playerName}戴上帽子登车，离开接待大厅前往小镇`,
      desireThreadUpdates: [],
      phaseTransition: { to: 'journey', location: '列车', timeOfDay, sceneTitle: '登车' },
    };
  }

  const host = present[0] || '镇民';
  return {
    narration:
      `${location}的日光落在木板路上。${host}在街边停下脚步，打量着你这个新面孔，` +
      `「日落前酒馆见，」他说，「我请你喝一杯，顺便告诉你镇上最近不太平。」他等着你的回答。`,
    sceneTitle: location,
    location,
    timeOfDay,
    options: ['答应日落前去酒馆', '先问他镇上出了什么事', '在镇上四处走走看看'],
    present: present.length ? present : [],
    decisions: [
      { character: host, decision: '主动结交这位新来的客人', reason: '镇上不太平，多一个朋友多一条路' },
    ],
    characterUpdates: present.length ? [{ name: host, present: true, affinityDelta: 2 }] : [],
    promiseUpdates: [
      { action: 'add', from: host, to: playerName, text: '日落前在酒馆请你喝一杯' },
    ],
    sceneItemUpdates: [],
    playerUpdate: null,
    memoryNote: `${host}约${playerName}日落前在酒馆见面`,
    desireThreadUpdates: [],
    conflictUpdates: [
      { title: '镇上不太平', gist: '镇民说最近不太平，日落前酒馆见分晓。', involved: [host] },
    ],
    phaseTransition: null,
  };
}
