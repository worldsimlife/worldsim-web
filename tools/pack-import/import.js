#!/usr/bin/env node
// pack-import — 上游 WorldSim worlds/<name>/ 目录 → worldsim-web pack 目录。
//
// 用法:
//   node tools/pack-import/import.js <上游world目录> <输出pack目录> [--pack-id westworld]
//     [--pack-name 西部世界] [--upstream "worldsim v0.36.0"]
//     [--reception-character Angela] [--initial-scene "Welcome Center"] [--initial-time 07:30]
//
// 做三件事（见仓库设计文档第 4 节）:
//   1. 校验完整性。口径借上游 scripts/worldctl.py validate: 硬错误 exit 1 不落盘,
//      内容警告只报告不阻断 (exit 0)。
//   2. 把档案编译成引擎种子 seed.json（只含档案节）, 保持公开/引擎分区。
//   3. 生成/更新 pack 清单 pack.json + theme.json + NOTICE.md, 记录上游版本对应关系。
// 作者层配置（reception/chat/engineLaws/aliases 等）只住在 pack.json、主题只住在
// theme.json, 不再复制进 seed; 运行时由服务端组装（见 packages/server/src/packs.js）,
// 改 pack.json/theme.json 即生效, 无需重跑导入。
//
// 绝不复制运行数据: states/、snaps/、scenes/ 一律不进 pack（理由见 README.md）。
// 零依赖, Node >= 20 ESM。

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

// ---------------------------------------------------------------- CLI

function parseArgs(argv) {
  const positional = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) opts[a.slice(2, eq)] = a.slice(eq + 1);
      else opts[a.slice(2)] = argv[++i];
    } else positional.push(a);
  }
  return { positional, opts };
}

const USAGE = `用法: node tools/pack-import/import.js <上游world目录> <输出pack目录> [选项]
选项:
  --pack-id <id>               pack 标识 (默认: 上游目录名)
  --pack-name <名称>           pack 显示名 (默认: SETTING.public.md 标题, westworld 为「西部世界」)
  --upstream <版本>            上游版本标注 (默认: "worldsim v0.36.0")
  --reception-character <名>   接待角色 (westworld 默认 Angela)
  --initial-scene <场景>       初始场景 (westworld 默认 "Welcome Center")
  --initial-time <HH:MM>       初始时刻 (westworld 默认 07:30)`;

const { positional, opts } = parseArgs(process.argv.slice(2));
if (opts.help || positional.length !== 2) {
  console.error(USAGE);
  process.exit(opts.help ? 0 : 2);
}
const srcDir = resolve(positional[0]);
const outDir = resolve(positional[1]);
const packId = opts['pack-id'] || basename(srcDir);
const upstream = opts.upstream || 'worldsim v0.36.0';

// 安全闸: 输出不能与源重叠, 否则清理生成目录时会误删上游档案。
if (srcDir === outDir || outDir.startsWith(srcDir + sep) || srcDir.startsWith(outDir + sep)) {
  console.error(`[ERR] 输出目录与上游目录重叠, 拒绝执行:\n  src=${srcDir}\n  out=${outDir}`);
  process.exit(2);
}
if (!existsSync(srcDir) || !statSync(srcDir).isDirectory()) {
  console.error(`[ERR] 上游 world 目录不存在: ${srcDir}`);
  process.exit(2);
}

// ---------------------------------------------------------------- 工具

const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

function readText(p) {
  return readFileSync(p, 'utf8');
}
function isNonEmptyFile(p) {
  return existsSync(p) && statSync(p).isFile() && readText(p).trim().length > 0;
}
function listFiles(dir, filter = () => true) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && filter(e.name))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, 'en'));
}
// 递归找含 REGION.md / REGION.public.md 的目录 (相对 regions/ 的路径, '' 为根)
function walkRegionDirs(root) {
  const found = [];
  const visit = (dir) => {
    const names = existsSync(dir) ? readdirSync(dir) : [];
    if (names.includes('REGION.md') || names.includes('REGION.public.md')) {
      found.push(dir);
    }
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) visit(join(dir, e.name));
    }
  };
  if (existsSync(root)) visit(root);
  return found.sort((a, b) => a.localeCompare(b, 'en'));
}

// ---------------------------------------------------------------- pack 作者层（保留）

// pack 目录里手工维护的作者层：pack.json 的 reception 扩展（转场/身份标签）、
// aliases（中文别名）、engineLaws（蒸馏法则）、playerCharacter、assets 清单，
// 以及整个 theme.json（设计令牌 + ui 文案/场景主题）。作者层只住在 pack.json /
// theme.json（单一源头），重新导入时保留合并、绝不复制进 seed；档案节仍以上游
// 为准。改作者层/主题直接改那两个文件即生效，不必重跑导入。
function readJsonIfExists(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}
const authoredPack = readJsonIfExists(join(outDir, 'pack.json')) ?? {};
const authoredTheme = readJsonIfExists(join(outDir, 'theme.json'));
const authoredNotice = existsSync(join(outDir, 'NOTICE.md'))
  ? readFileSync(join(outDir, 'NOTICE.md'), 'utf8')
  : null;

// ---------------------------------------------------------------- 校验 + 提取: 设定

const settingPublicPath = join(srcDir, 'SETTING.public.md');
let settingPublic = '';
if (!existsSync(settingPublicPath)) warn('SETTING.public.md 缺失（单层世界）, seed.settingPublic 为空串, 公开常识由档案与 pack 作者层承载');
else if (!isNonEmptyFile(settingPublicPath)) err('SETTING.public.md 为空文件');
else settingPublic = readText(settingPublicPath);

// pack 显示名: 显式参数 > westworld 约定名 > SETTING.public.md 一级标题 > pack-id
function titleOf(md) {
  const m = md.match(/^#\s+(.+)$/m);
  return m ? m[1].trim() : '';
}
const packName =
  opts['pack-name'] ||
  (packId === 'westworld' ? '西部世界' : '') ||
  titleOf(settingPublic).split(/[—\-–]/)[0].trim() ||
  packId;

// ---------------------------------------------------------------- 校验 + 提取: 角色

// 自主性档位枚举 (上游 references/keys.md: 仅循环角色, 脚本→漂移→觉醒→变质)
const TIERS = ['脚本', '漂移', '觉醒', '变质'];

const charDir = join(srcDir, 'characters');
const charEngineDir = join(charDir, '_engine');
const publicCharFiles = listFiles(charDir, (n) => /^CHAR_.+\.md$/.test(n));
const engineCharFiles = listFiles(charEngineDir, (n) => /^CHAR_.+\.md$/.test(n));

if (!existsSync(charDir)) err('characters/ 目录缺失');
if (publicCharFiles.length === 0) err('characters/ 下没有 CHAR_*.md 公开档案');
const hasEngineLayer = existsSync(charEngineDir);
if (!hasEngineLayer) {
  warn('characters/_engine/ 缺失（单层世界）, engineArchive 为空串、tier 为 null（非循环）');
}
for (const f of publicCharFiles) {
  if (hasEngineLayer && !engineCharFiles.includes(f)) err(`characters/${f} 缺少引擎档案 characters/_engine/${f}`);
}
for (const f of engineCharFiles) {
  if (!publicCharFiles.includes(f)) err(`characters/_engine/${f} 是孤儿引擎档案（无对应公开档案）`);
}

// 名字取法: 档案标题/姓名行均为英文名（中文只出现在身份描述里, 如黑衣人的「黑衣客」,
// 不是可靠的中文名来源）, 故 name = 文件名 CHAR_ 之后的部分, 与档案「姓名：」行核对一致
// （Guest 例外: 姓名行是「未知（首次启动时询问用户）」, 用文件名 Guest）。
// identity 取「简介：」行, 缺失时退到标题「—」之后的部分, 再缺失留空并警告。
function extractIdentity(md) {
  const intro = md.match(/^[- ]*简介[:：]\s*(.+)$/m);
  if (intro) return intro[1].trim();
  const title = titleOf(md);
  const dash = title.split(/\s[—–-]\s/);
  if (dash.length > 1) return dash.slice(1).join(' — ').trim();
  return '';
}

// tier 取引擎档案「世界法则·循环注册」节: 角色类型 + 自主性初始值。
// 非循环角色（管理者/外部者, 自主性初始值=不适用）tier=null。
function extractTier(engineMd, label) {
  const type = engineMd.match(/角色类型\**[:：]\s*([^\n]+)/)?.[1]?.trim() || '';
  const raw = engineMd.match(/自主性初始值\**[:：]\s*([^\n（(]+)/)?.[1]?.trim() || '';
  if (!type && !raw) {
    err(`${label}: 引擎档案缺「循环注册」（角色类型/自主性初始值）, 无法判定 tier`);
    return null;
  }
  if (raw === '不适用' || (type && !type.includes('循环角色'))) {
    if (TIERS.includes(raw)) {
      err(`${label}: 角色类型「${type}」非循环角色, 但自主性初始值=「${raw}」, 档案自相矛盾`);
    }
    return null;
  }
  if (TIERS.includes(raw)) return raw;
  err(`${label}: 自主性初始值「${raw || '(空)'}」不在枚举 ${TIERS.join('/')} 内（上游格式可能已变）`);
  return null;
}

const characters = [];
const seenNames = new Set();
for (const f of publicCharFiles) {
  const name = f.replace(/^CHAR_/, '').replace(/\.md$/, '');
  if (seenNames.has(name)) err(`角色名重复: ${name}`);
  seenNames.add(name);
  const pubPath = join(charDir, f);
  const engPath = join(charEngineDir, f);
  if (!isNonEmptyFile(pubPath)) err(`characters/${f} 为空文件`);
  if (existsSync(engPath) && !isNonEmptyFile(engPath)) err(`characters/_engine/${f} 为空文件`);
  const publicArchive = existsSync(pubPath) ? readText(pubPath) : '';
  const engineArchive = existsSync(engPath) ? readText(engPath) : '';
  const identity = extractIdentity(publicArchive);
  if (!identity) warn(`characters/${f}: 未提取到身份（简介行/标题）, identity 留空`);
  const aliases = authoredPack.aliases?.[name];
  characters.push({
    name,
    identity,
    tier: engineArchive ? extractTier(engineArchive, `characters/_engine/${f}`) : null,
    ...(Array.isArray(aliases) && aliases.length ? { aliases } : {}),
    publicArchive,
    engineArchive,
  });
}

// ---------------------------------------------------------------- 校验 + 提取: 区域

// 上游区域是嵌套树: 每个节点目录含 REGION.md（引擎版）+ REGION.public.md（公开版）。
// 例外: 容器节点（regions/ 根、Westworld Park 1）只有引擎版、无公开版——它们是
// 世界容器而非可进入舞台。处理: 原文照抄进 pack, seed.regions 只收成对节点,
// 容器单列 seed.regionContainers 并给警告（不阻断, 借 worldctl 内容警告口径）。
// 反之有公开版无引擎版 = 硬错误（分区破损）。
const regionsRoot = join(srcDir, 'regions');
if (!existsSync(regionsRoot)) err('regions/ 目录缺失');
const regions = [];
const regionContainers = [];
for (const dir of walkRegionDirs(regionsRoot)) {
  const rel = relative(regionsRoot, dir); // '' = regions/ 根
  const label = rel ? `regions/${rel}` : 'regions/（根）';
  const engPath = join(dir, 'REGION.md');
  const pubPath = join(dir, 'REGION.public.md');
  const hasEng = existsSync(engPath);
  const hasPub = existsSync(pubPath);
  if (hasPub && !hasEng) err(`${label}: 有 REGION.public.md 但缺 REGION.md（引擎版）`);
  if (hasEng && !isNonEmptyFile(engPath)) err(`${label}/REGION.md 为空文件`);
  if (hasPub && !isNonEmptyFile(pubPath)) err(`${label}/REGION.public.md 为空文件`);
  const engineArchive = hasEng ? readText(engPath) : '';
  const publicArchive = hasPub ? readText(pubPath) : '';
  // 区域名取目录名（根容器取标题）; 标题里的中文名（如「Sweetwater / 甜水镇」）不作 name,
  // 与角色同口径: name 是稳定标识, 中文名留在档案原文里。
  const name = rel ? basename(dir) : titleOf(engineArchive) || packName;
  const entry = { name, path: rel ? `regions/${rel}` : 'regions', publicArchive, engineArchive };
  if (hasEng && hasPub) regions.push(entry);
  else if (hasEng) {
    // 有子区域目录的才是容器；叶子节点只有 REGION.md 是单层世界档案，
    // 公开/引擎同文（无分区可分），进 seed.regions。
    const hasChildRegions = readdirSync(dir, { withFileTypes: true })
      .some((e) => e.isDirectory());
    if (hasChildRegions || !rel) {
      regionContainers.push(entry);
      warn(`${label}: 只有 REGION.md 无公开版, 按容器节点处理（原文复制, 不进 seed.regions, 见 seed.regionContainers）`);
    } else {
      regions.push({ ...entry, publicArchive: engineArchive });
      warn(`${label}: 单层区域档案（只有 REGION.md）, 公开/引擎同文进 seed.regions`);
    }
  }
}
if (regions.length === 0) err('regions/ 下没有可用区域节点（成对或单层叶子）');

// ---------------------------------------------------------------- 提取: 互锁时刻表

// 来源: story_architecture/LOOPS.md「跨角色互锁时刻表」表格（时刻 | 互锁事件 | 涉及角色）。
// 这是上游唯一结构化的互锁表; CROSS_NARRATIVES.md 是散文暗线矩阵, 不做结构化解析
// （原文随 story_architecture/ 复制, 引擎按需喂入）, 避免编造。
// - timeOfDay: 时刻单元格原文（如 "06:30-07:30"、"触发式"）
// - characters: 在「涉及角色」单元格里匹配已知角色全名或名（first name）别名,
//   归一为全名; 非角色词（Mesa、现场对抗方、系统监测）自然落选
// - location: 只从事件描述里命中已知地点词才填, 命中不到留 null, 不推测
// - public: false —— 互锁表是引擎协调索引（LOOPS.md 自述「数据层·非行为指令」）,
//   角色不应预知时刻表; 事件本身在场景中是否可见由叙事决定
const PLACE_KEYWORDS = [
  ['Welcome Center', 'Welcome Center'],
  ['Mariposa', 'Mariposa'],
  ['Train No. 39', 'Train No. 39'],
  ['Mesa', 'Mesa Hub'],
  ['主街', 'Sweetwater Main Street'],
  ['甜水镇', 'Sweetwater'],
  ['Sweetwater', 'Sweetwater'],
  ['牧场', 'Abernathy Ranch'],
  ['火车站', 'Train Station'],
  ['Pariah', 'Pariah'],
  ['Escalante', 'Escalante'],
];

function parseInterlocks() {
  const loopsPath = join(srcDir, 'story_architecture', 'LOOPS.md');
  if (!existsSync(loopsPath)) {
    warn('story_architecture/LOOPS.md 缺失, interlocks 为空');
    return [];
  }
  const md = readText(loopsPath);
  const section = md.split(/^##\s+.*互锁时刻表.*$/m)[1];
  if (!section) {
    warn('LOOPS.md 未找到「跨角色互锁时刻表」节, interlocks 为空（上游格式可能已变）');
    return [];
  }
  // 别名表: 全名 + 首词名（Teddy→Teddy Flood、Sheriff→Sheriff Pickett、Peter→Peter Abernathy…）
  // 长名优先匹配, 避免短名抢先命中。
  const aliases = [];
  for (const c of characters) {
    aliases.push([c.name, c.name]);
    const first = c.name.split(' ')[0];
    if (first !== c.name && first.length > 2) aliases.push([first, c.name]);
  }
  aliases.sort((a, b) => b[0].length - a[0].length);

  const rows = [];
  for (const line of section.split('\n')) {
    const m = line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*$/);
    if (!m) continue;
    const [, timeOfDay, description, who] = m.map((s) => s.trim());
    if (timeOfDay === '时刻' || /^-+$/.test(timeOfDay)) continue; // 表头/分隔行
    const chars = [];
    for (const [alias, full] of aliases) {
      // 英文别名按词边界匹配; 命中顺序按别名表（长名优先）, 输出再按原文出现位置排序
      const re = new RegExp(`(^|[^A-Za-z])${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z]|$)`);
      const hit = who.match(re);
      if (hit && !chars.some((c) => c.name === full)) {
        chars.push({ name: full, at: hit.index });
      }
    }
    chars.sort((a, b) => a.at - b.at);
    const places = [];
    for (const [kw, place] of PLACE_KEYWORDS) {
      if (description.includes(kw) && !places.includes(place)) places.push(place);
    }
    rows.push({
      id: `IL-${String(rows.length + 1).padStart(2, '0')}`,
      timeOfDay,
      location: places.length ? places.join(' / ') : null,
      characters: chars.map((c) => c.name),
      description,
      public: false,
    });
  }
  if (rows.length === 0) warn('LOOPS.md 互锁时刻表解析出 0 行（上游格式可能已变）');
  const noLoc = rows.filter((r) => !r.location).length;
  if (noLoc > 0) warn(`interlocks: ${rows.length} 条中 ${noLoc} 条事件描述未含已知地点词, location=null（不推测补全）`);
  return rows;
}
const interlocks = parseInterlocks();

// ---------------------------------------------------------------- 提取: 冲突种子

// story_architecture/CONFLICTS_SEED.md 是上游结构化冲突种子（CT-xx: 描述 /
// 对抗双方 / 被争夺资源 / 关联角色）。解析为 seed.conflicts：title 取描述
// 「·」之后，detail 为引擎层台账行（对抗+资源），involved 归一角色名。
// 解析不到的格式只警告不编造。
function parseConflicts() {
  const path = join(srcDir, 'story_architecture', 'CONFLICTS_SEED.md');
  if (!existsSync(path)) {
    warn('story_architecture/CONFLICTS_SEED.md 缺失, conflicts 为空');
    return [];
  }
  const md = readText(path);
  const blocks = md.split(/^(CT-\d+):\s*$/m).slice(1);
  const out = [];
  for (let i = 0; i + 1 < blocks.length; i += 2) {
    const code = blocks[i];
    const body = blocks[i + 1];
    const desc = body.match(/^\s*描述[:：]\s*(.+)$/m)?.[1]?.trim() ?? '';
    const versus = body.match(/^\s*对抗双方[:：]\s*(.+)$/m)?.[1]?.trim() ?? '';
    const resource = body.match(/^\s*被争夺资源[:：]\s*(.+)$/m)?.[1]?.trim() ?? '';
    const involved = characters
      .filter((c) => body.includes(c.name))
      .map((c) => c.name);
    const title = desc.includes('·') ? desc.split('·').slice(1).join('·').trim() : desc || code;
    out.push({
      code,
      title,
      detail: [versus, resource].filter(Boolean).join('；'),
      involved,
    });
  }
  if (out.length === 0) warn('CONFLICTS_SEED.md 解析出 0 条冲突（上游格式可能已变）');
  return out;
}
const conflicts = parseConflicts();

// ---------------------------------------------------------------- 主题令牌

// pack 自带主题层（设计文档第 4 节三级深度之一: 设计令牌）。
// web 端把 periods.<档>.cssVariables 写入 :root 即可消费; 档位由场景/时段决定:
// reception=纯白大厅（Welcome Center）, day=沙色日光, dusk=黄昏橙红, night=夜晚深色。
// 字体只用系统字体栈（自托管/不依赖外链字体, 见设计文档第 6 节）。
function westworldTheme() {
  const period = (label, v) => ({ label, cssVariables: v });
  return {
    name: 'westworld',
    label: '西部世界 · 纯白大厅 / 沙色日光 / 黄昏橙红 / 夜晚深色',
    fonts: {
      serif: '"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", Georgia, serif',
      sans: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", system-ui, sans-serif',
      mono: '"SF Mono", "Cascadia Code", Consolas, monospace',
    },
    radius: { sm: '6px', md: '12px', lg: '20px', pill: '999px' },
    spacing: { xs: '4px', sm: '8px', md: '16px', lg: '24px', xl: '40px' },
    periods: {
      reception: period('纯白大厅', {
        '--bg': '#f7f5f0', '--surface': '#ffffff', '--surface-muted': '#efece4',
        '--text': '#23201b', '--muted': '#7a7466', '--border': '#e3ded2',
        '--accent': '#9a7b4f', '--on-accent': '#ffffff',
        '--shadow': '0 12px 40px rgba(60, 50, 30, 0.10)',
      }),
      day: period('沙色日光', {
        '--bg': '#f2e7d3', '--surface': '#faf3e3', '--surface-muted': '#e9dcc0',
        '--text': '#3a2d1c', '--muted': '#8a7554', '--border': '#dcc9a3',
        '--accent': '#a35d2a', '--on-accent': '#fff8ec',
        '--shadow': '0 12px 40px rgba(90, 60, 20, 0.14)',
      }),
      dusk: period('黄昏橙红', {
        '--bg': '#3d241c', '--surface': '#4d2d21', '--surface-muted': '#5d3827',
        '--text': '#f6e3d3', '--muted': '#c99a7d', '--border': '#6e4430',
        '--accent': '#e07a3f', '--on-accent': '#2a160d',
        '--shadow': '0 12px 40px rgba(0, 0, 0, 0.35)',
      }),
      night: period('夜晚深色', {
        '--bg': '#14161c', '--surface': '#1d2029', '--surface-muted': '#262a36',
        '--text': '#e8e4d8', '--muted': '#9a958a', '--border': '#333847',
        '--accent': '#c9a86a', '--on-accent': '#1a1608',
        '--shadow': '0 12px 40px rgba(0, 0, 0, 0.45)',
      }),
    },
    // 场景 → 档位直达映射（优先于时段）; 其余场景按世界内时刻落档
    scenePeriods: { 'Welcome Center': 'reception', 'Train No. 39': 'reception' },
    hourPeriods: [
      { from: '05:00', to: '16:59', period: 'day' },
      { from: '17:00', to: '19:59', period: 'dusk' },
      { from: '20:00', to: '04:59', period: 'night' },
    ],
  };
}
function neutralTheme() {
  const t = westworldTheme();
  return { ...t, name: 'neutral', label: '中性默认主题', scenePeriods: {} };
}
const theme = authoredTheme ?? (packId === 'westworld' ? westworldTheme() : neutralTheme());
if (authoredTheme) console.error('[INFO] theme.json 为 pack 作者层, 重新导入保留原文');

// ---------------------------------------------------------------- 接待配置

// 接待环节是 pack 可配置项（设计文档第 4 节）: 引擎只认「接待角色 + 欲望多线索 +
// 仪式选择 + 转场」抽象。westworld 实例: Angela 迎宾、帽子/服饰/武器、登车进镇。
const isWestworld = packId === 'westworld';
const reception = {
  character: opts['reception-character'] || (isWestworld ? 'Angela' : null),
  initialScene: opts['initial-scene'] || (isWestworld ? 'Welcome Center' : null),
  initialTime: opts['initial-time'] || (isWestworld ? '07:30' : null),
  ...(isWestworld
    ? {
        desireThreads: true, // 欲望以多条线索记录, 不压成一句目标
        ritualChoices: ['hat', 'outfit', 'weapon'],
        transition: {
          action: '穿过转场门，登上39号列车',
          location: '39号列车车厢',
          sceneTitle: '登上39号列车',
          timeOfDay: '清晨',
        },
      }
    : {}),
  // 作者层覆盖（转场文案/身份标签/默认身份等 pack 专属配置）
  ...(authoredPack.reception ?? {}),
};
if (reception.character && !characters.some((c) => c.name === reception.character)) {
  err(`接待角色「${reception.character}」不在角色档案中`);
}
if (reception.initialScene && !regions.some((r) => r.name === reception.initialScene)) {
  warn(`初始场景「${reception.initialScene}」未在区域节点中找到（可能为未建档子区域）`);
}

// ---------------------------------------------------------------- 校验汇总（硬错误不落盘）

for (const w of warnings) console.error(`[WARN] ${w}`);
if (errors.length > 0) {
  for (const e of errors) console.error(`[ERR] ${e}`);
  console.error(`\n校验失败: ${errors.length} 个错误, ${warnings.length} 个警告。未写入任何文件。`);
  process.exit(1);
}

// ---------------------------------------------------------------- 生成 pack

// 只清理导入器生成的路径; assets/ 等素材层手工维护, 重新导入不触碰。
const GENERATED = [
  'pack.json', 'seed.json', 'theme.json', 'NOTICE.md', 'SETTING.public.md', 'SETTING.md',
  'characters', 'regions', 'story_architecture',
];
mkdirSync(outDir, { recursive: true });
for (const g of GENERATED) rmSync(join(outDir, g), { recursive: true, force: true });

const writeJson = (name, obj) =>
  writeFileSync(join(outDir, name), JSON.stringify(obj, null, 2) + '\n', 'utf8');

// 原文复制: 公开设定 / 引擎版设定 / 角色（公开+引擎）/ 区域树 / 故事架构。
// 不复制: states/、snaps/、scenes/（运行数据）。
// SETTING.md 是引擎层世界设定（与角色/区域引擎档案同层）, 进 seed.settingEngine,
// 永不下发 UI; 上游若无此文件则 seed.settingEngine 为 null。
if (settingPublic) writeFileSync(join(outDir, 'SETTING.public.md'), settingPublic, 'utf8');
const settingEnginePath = join(srcDir, 'SETTING.md');
const settingEngine = existsSync(settingEnginePath) && isNonEmptyFile(settingEnginePath)
  ? readFileSync(settingEnginePath, 'utf8')
  : null;
if (settingEngine) writeFileSync(join(outDir, 'SETTING.md'), settingEngine, 'utf8');
else warn('SETTING.md（引擎版世界设定）缺失, seed.settingEngine 为 null');
mkdirSync(join(outDir, 'characters'), { recursive: true });
if (hasEngineLayer) mkdirSync(join(outDir, 'characters', '_engine'), { recursive: true });
for (const f of publicCharFiles) {
  cpSync(join(charDir, f), join(outDir, 'characters', f));
  if (hasEngineLayer) cpSync(join(charEngineDir, f), join(outDir, 'characters', '_engine', f));
}
cpSync(regionsRoot, join(outDir, 'regions'), { recursive: true });
const storyArchDir = join(srcDir, 'story_architecture');
if (existsSync(storyArchDir)) {
  cpSync(storyArchDir, join(outDir, 'story_architecture'), { recursive: true });
} else {
  warn('story_architecture/ 缺失, 未复制');
}

// seed.json —— 只含档案节（设定/角色/区域/互锁/冲突）。作者层与主题不进 seed:
// pack.json / theme.json 是各自的单一源头, 服务端运行时组装成引擎消费的 seed
// 形状（.pack / .pack.theme）。公开/引擎分区保持: publicArchive 只含角色可见
// 档案, engineArchive 只含引擎/作者层, 喂 prompt 时不得混喂（见 README）。
const seed = {
  settingPublic,
  settingEngine,
  characters,
  regions,
  regionContainers,
  interlocks,
  conflicts,
};
writeJson('seed.json', seed);
writeJson('theme.json', theme);

const packJson = {
  id: packId,
  name: packName,
  upstream,
  reception,
  ...(authoredPack.aliases ? { aliases: authoredPack.aliases } : {}),
  ...(authoredPack.engineLaws ? { engineLaws: authoredPack.engineLaws } : {}),
  ...(authoredPack.playerCharacter ? { playerCharacter: authoredPack.playerCharacter } : {}),
  ...(authoredPack.chat ? { chat: authoredPack.chat } : {}),
  theme: { file: 'theme.json', name: theme.name, periods: Object.keys(theme.periods ?? {}) },
  assets: authoredPack.assets ?? {
    dir: 'assets',
    note: '场景图/角色图（AI 生成）手工维护于此, 重新导入不覆盖; 当前未随导入生成素材',
  },
  contents: {
    settingPublic: 'SETTING.public.md',
    characters: 'characters/（公开）+ characters/_engine/（引擎层）',
    regions: 'regions/（嵌套区域树, REGION.md 引擎版 + REGION.public.md 公开版）',
    storyArchitecture: 'story_architecture/',
    seed: 'seed.json',
    notice: 'NOTICE.md',
  },
  counts: {
    characters: characters.length,
    regions: regions.length,
    regionContainers: regionContainers.length,
    interlocks: interlocks.length,
    conflicts: conflicts.length,
  },
  generatedBy: 'tools/pack-import/import.js',
};
writeJson('pack.json', packJson);

writeFileSync(
  join(outDir, 'NOTICE.md'),
  authoredNotice ?? (
  isWestworld
    ? `# NOTICE — 西部世界 pack

本 pack 是**非官方粉丝项目**，与 HBO、Warner Bros. Discovery 无关，未获其背书或授权。
「Westworld / 西部世界」及相关角色名、Delos、Sweetwater 等世界观元素为其权利方所有；
本项目仅以粉丝创作与技术研究为目的使用这些名称与设定元素。

- 档案与设定文本（characters/、regions/、story_architecture/、SETTING.public.md 及
  seed.json 中对应内容）来自上游 WorldSim 项目（${upstream}），以 MIT 许可证发布，
  Copyright (c) 2026 WorldSim.Life。原文复制，未作改写。
- 本 pack 内的图片素材（如有，见 assets/）为 AI 生成。
- 本世界包含成人、暴力等主题内容，仅供成年用户在自托管环境中使用。
`
    : `# NOTICE — ${packName} pack

- 档案与设定文本来自上游 WorldSim 项目（${upstream}），以 MIT 许可证发布，
  Copyright (c) 2026 WorldSim.Life。原文复制，未作改写。
- 本 pack 内的图片素材（如有，见 assets/）为 AI 生成。
`),
  'utf8',
);

// ---------------------------------------------------------------- 报告

const tierCount = {};
for (const c of characters) tierCount[c.tier ?? '非循环'] = (tierCount[c.tier ?? '非循环'] || 0) + 1;
console.log(`pack 已生成: ${outDir}`);
console.log(`  id=${packId} name=${packName} upstream=${upstream}`);
console.log(`  角色 ${characters.length}（tier 分布: ${Object.entries(tierCount).map(([k, v]) => `${k} ${v}`).join(' / ')}）`);
console.log(`  区域 ${regions.length} 成对节点 + ${regionContainers.length} 容器节点`);
console.log(`  interlocks ${interlocks.length} 条（location 已填 ${interlocks.filter((i) => i.location).length}）`);
console.log(`  conflicts ${conflicts.length} 条种子`);
console.log(`  警告 ${warnings.length} 条（见上, 不阻断）`);
