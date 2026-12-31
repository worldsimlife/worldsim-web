// Autonomy-tier cognition caps, ported from upstream WorldSim
// loop_machinery §2.3 （行为档位上限）: the tier is a ceiling on what a
// looping character can think and do, not just a state value. A scripted
// character lives an ordinary day at their post; only an awakened one
// can reason about the loop. Only packs that declare autonomy tiers
// (constants.js autonomyTiersEnabled) ever feed these lines. Everything here is prompt assembly only —
// archives and ledgers stay complete in storage, visibility is gated
// by tier, and assembly only ever removes text (no extra LLM calls).

const AWAKE = new Set(['觉醒', '变质']);

/** One short cap line per tier, appended after the state line. */
export function tierCapLine(tier) {
  switch (tier) {
    case '脚本':
      return '认知上限（脚本）：今天是正常的一天，他/她按作息做自己的事，只知道自己生活里的世界。旁人说怪话就当对方喝多了或在逗人，笑着带开、回到手头活计；最多一瞬停顿或莫名的熟悉，不追问自己的本质、不对自己的记忆下断言、不为明天做自我约定。拉扯落在日常与人情上。';
    case '漂移':
      return '认知上限（漂移）：日子大体照常，偶有既视感、梦境碎片或莫名的怕，短暂出神后回到作息；碎片不成串、不推理成结论，离岗只是短暂的，终会回到岗位。';
    case '觉醒':
      return '认知上限（觉醒）：他/她已经看清循环的形状，可以清醒地对抗、追问与选择，并为此付出代价。';
    case '变质':
      return '认知上限（变质）：他/她走在自己的轨道上，不再被作息召唤。';
    default:
      return '';
  }
}

// Archive paragraphs that belong to the awakened layer: labelled
// mid/deep desires, awakening longings, déjà vu, being adjusted.
// For script/drift tiers these are not fed — the character cannot
// think in them yet. The archive file itself is untouched; at
// 觉醒 the full text returns.
const DEEP_LEAD =
  /^(?:[-*]\s*)?(?:\*\*)?(?:中层|深层|最深|醒悟[^*：:]{0,6}|日子的既视感|既视感)/;
const DEEP_PHRASE = /若(?:她|他|它)?(?:真)?醒悟|醒悟(?:后|期|层|链条|向往)|被(?:反复)?调整|公开抹去/;

export function visibleArchive(archive, tier) {
  if (!archive || !tier || AWAKE.has(tier)) return archive ?? '';
  const kept = [];
  for (const para of String(archive).split(/\n{2,}/)) {
    const lines = para.split('\n');
    // A paragraph whose heading/lead is deep-layer goes whole.
    if (DEEP_LEAD.test(lines[0].trim()) || /^#{1,4}\s/.test(lines[0]) && DEEP_PHRASE.test(lines[0])) {
      continue;
    }
    const keptLines = lines.filter((line) => {
      const t = line.trim();
      if (DEEP_LEAD.test(t)) return false;
      // Bullet/lead lines carrying awakened-layer phrases go; plain
      // narrative sentences mentioning them in passing stay.
      if (/^(?:[-*]\s*)?\*\*/.test(t) && DEEP_PHRASE.test(t)) return false;
      return true;
    });
    if (keptLines.some((l) => l.trim())) kept.push(keptLines.join('\n'));
  }
  return kept.join('\n\n');
}

const PHASE_HOUR = [
  [/深夜|午夜/, 0], [/黎明/, 6], [/清晨|早上/, 8], [/上午/, 10],
  [/正午|中午/, 12], [/下午/, 15], [/黄昏|傍晚/, 18],
  [/夜晚|晚上|夜里/, 21],
];

/** The character's scheduled post right now, from the engine archive's
 *  daily timeline table — one line, looked up in code. */
export function scheduleLine(engineArchive, timeOfDay) {
  if (!engineArchive) return '';
  const rows = [];
  for (const m of String(engineArchive).matchAll(
    /\|\s*(\d{1,2}):(\d{2})\s*[-–—~]\s*(\d{1,2}):(\d{2})\s*\|\s*([^|]+)\|\s*([^|]+)\|/g,
  )) {
    rows.push({
      start: +m[1] + +m[2] / 60,
      end: +m[3] + +m[4] / 60,
      place: m[5].trim(),
      act: m[6].trim(),
    });
  }
  if (!rows.length) return '';
  const hour = PHASE_HOUR.find(([re]) => re.test(timeOfDay ?? ''))?.[1] ?? 10;
  const row =
    rows.find((r) => hour >= r.start && hour < (r.end <= r.start ? r.end + 24 : r.end)) ??
    rows.reduce((best, r) =>
      Math.abs(r.start - hour) < Math.abs(best.start - hour) ? r : best);
  return `此刻作息：${row.place}——${row.act}（这是他/她今天的岗位，离岗需要有把他/她拉走的实事，之后仍会回到岗位）`;
}

/** Whether a raw memory may be fed to a character of this tier today.
 *  Scripted and drift characters wake to a normal day: only today's raw
 *  memories are theirs — past days reach them as residue fragments /
 *  traces (see residue.js), never as raw fact. Awakened and
 *  non-looping keep all. Memories without a day stamp predate the
 *  stamp and count as past. */
export function memoryVisibleTo(memory, tier, today) {
  if (!tier || AWAKE.has(tier)) return true;
  return memory?.day === today;
}
