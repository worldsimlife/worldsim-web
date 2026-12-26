// Scene stills （剧照） and the album （相册）: one generated image per
// scene the player chooses to keep. The offer is deliberately sparse —
// only the scene where the location changed and the latest scene show
// the quiet placeholder; consecutive scenes in one place stay clean.
// Generation happens only on the player's click, never during play.
//
// Consistency comes from the prompt (scene, present characters'
// archive appearance, time of day, pack style) and, when the image
// provider accepts reference images, from the pack's own scene asset
// and character portraits passed alongside. The space deployment's
// image tool takes no reference images, so there the prompt alone
// carries likeness: each present character's face, hair and clothing
// are anchored item by item from their archive appearance section
// (full section, not a head-truncated excerpt — clothing detail
// usually sits after the face paragraph and was being cut off),
// plus the clothing-bearing sentences of the overall-image section
// for packs that state the outfit there. Characters the pack bars
// from chat (minors above all) never enter the prompt's cast: a still
// of a scene they stood in describes the place and the others, not
// their likeness.

import { chatExcludedNames } from './chat.js';

/**
 * Should this scene show the still placeholder?
 * input: { location, prevLocation, isLatest, hasStill, hadStill,
 *          imageAvailable }
 * - no image provider -> never (no dead buttons)
 * - a current still already shows -> no placeholder (the image is there)
 * - scene-change scene (incl. the first) or latest scene -> yes
 * - a scene whose still was deleted from the album returns to the
 *   placeholder even if it is no longer latest (hadStill)
 */
export function stillOffer(input) {
  if (!input?.imageAvailable || input.hasStill) return false;
  if (input.hadStill) return true;
  if (input.isLatest) return true;
  const loc = String(input.location ?? '').trim();
  const prev = input.prevLocation == null ? null : String(input.prevLocation).trim();
  if (prev === null) return true; // first scene of the journey
  return loc !== prev;
}

function archiveSection(archive, headings) {
  if (typeof archive !== 'string') return '';
  for (const heading of headings) {
    const m = archive.match(new RegExp(`^#{2,4}\\s*${heading}\\s*$`, 'm'));
    if (!m) continue;
    const rest = archive.slice(m.index + m[0].length);
    const next = rest.search(/^#{1,4}\s/m);
    const body = (next >= 0 ? rest.slice(0, next) : rest).trim();
    if (body) return body;
  }
  return '';
}

function sentences(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[。！？；])\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Join whole sentences up to a cap; never cut mid-sentence, so a
 *  clothing clause is either fully present or fully absent. The
 *  first sentence always survives even if it alone exceeds the cap. */
function capSentences(list, cap) {
  const out = [];
  let len = 0;
  for (const s of list) {
    if (out.length && len + s.length > cap) break;
    out.push(s);
    len += s.length;
  }
  return out.join('');
}

// Sentences that state what someone wears: garment, cut and fabric
// words. Generic across packs — no character or place names.
const CLOTHING_RE = /穿|裙|礼服|衬衫|外套|大衣|马甲|背心|西装|制服|围裙|长裤|短裤|裤子|靴|鞋|帽|领口|高领|低领|圆领|袖|露背|抹胸|紧身衣|披肩|斗篷|长袍|旗袍|和服|缎面|蕾丝|棉麻|丝绸|皮革|布料|面料|衣着|装扮|打扮/;
// Scent/aura sentences mention fabric only as metaphor; they carry
// no drawable clothing fact unless they also name a garment.
const SCENT_RE = /气味|香气|味道|香水|闻起来/;
const GARMENT_RE = /穿|裙|礼服|衬衫|外套|马甲|背心|西装|制服|围裙|长裤|靴|鞋|帽|紧身衣|披肩|长袍/;

function clothingSentences(text, cap) {
  return capSentences(
    sentences(text).filter(
      (s) => CLOTHING_RE.test(s) && !(SCENT_RE.test(s) && !GARMENT_RE.test(s)),
    ),
    cap,
  );
}

/** Present characters who may appear in a still prompt: real archive
 *  characters, not pack-excluded, not the player character. */
export function stillCast(seed, present) {
  const excluded = new Set(chatExcludedNames(seed));
  const known = new Set((seed?.characters ?? []).map((c) => c.name));
  return (present ?? []).filter(
    (name) => known.has(name) && !excluded.has(name)
      && name !== seed?.pack?.playerCharacter,
  );
}

/**
 * Prompt for one scene still. scene: { location, sceneTitle, phase,
 * day, narration, present } — narration is the scene's own text; only
 * its opening moment is quoted so the image stays one frame, not a
 * summary of everything that happened.
 *
 * Each cast member is anchored item by item: the full appearance
 * section (face shape, hair style and colour, clothing colour /
 * neckline / back / cut / fabric as the archive states them), plus
 * any clothing sentences from the overall-image section that the
 * appearance section does not already carry.
 */
export function stillPrompt(seed, scene) {
  const cast = stillCast(seed, scene?.present);
  const seedChars = new Map((seed?.characters ?? []).map((c) => [c.name, c]));
  const people = cast.map((name) => {
    const c = seedChars.get(name);
    // Full appearance section, minus pure-scent sentences: they
    // state nothing drawable and dilute the visual anchor.
    const appearance = capSentences(
      sentences(archiveSection(c?.publicArchive, ['外貌']))
        .filter((s) => !(SCENT_RE.test(s) && !GARMENT_RE.test(s))),
      1000,
    );
    const overallClothing = clothingSentences(
      archiveSection(c?.publicArchive, ['整体形象']), 420,
    );
    const lines = [`- ${name}${c?.identity ? `（${c.identity}）` : ''}`];
    if (appearance) lines.push(`  外貌与衣着：${appearance}`);
    if (overallClothing && !appearance.includes(overallClothing)) {
      lines.push(`  衣着补充：${overallClothing}`);
    }
    return lines.join('\n');
  });
  const moment = String(scene?.narration ?? '')
    .replace(/\s+/g, ' ').trim().slice(0, 500);
  const style = typeof seed?.pack?.chat?.stillStyle === 'string'
    ? seed.pack.chat.stillStyle
    : (typeof seed?.pack?.chat?.portraitStyle === 'string'
      ? seed.pack.chat.portraitStyle : '');
  const where = [scene?.location, scene?.sceneTitle ? `《${scene.sceneTitle}》` : '']
    .filter(Boolean).join(' ');
  const when = [scene?.day ? `第${scene.day}天` : '', scene?.phase]
    .filter(Boolean).join(' · ');
  return [
    `横幅电影剧照：${where}${when ? `，${when}` : ''}。`,
    moment ? `这一幕的瞬间：${moment}` : '',
    people.length
      ? '画面里的人物逐人锚定如下：每个人的脸型、发型与发色、衣着的颜色、领型、露背与款式、材质，都逐项照其设定原文画，不得改色、换款、增减衣物或换发型，设定没写的不要自行添加标志性衣物：\n'
        + people.join('\n')
      : '',
    people.length
      ? '画面中只出现上面列出的人物，不要添加任何其他人物、路人或背景人影；叙事中的「你」是观看者视角，最多露手或肩背，不要露脸。'
      : '画面中不要出现人物。',
    style,
    '单一瞬间、自然光影、人物与场景比例真实；画面里不要出现任何文字、水印或边框。',
  ].filter(Boolean).join('\n');
}
