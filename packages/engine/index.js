export { createInitialState, advanceDay } from './src/state.js';
export { buildPrompt } from './src/prompt.js';
export { SETTLEMENT_SCHEMA, settlementSchema } from './src/schema.js';
export { applySettlement, playerDilemmaAllowed } from './src/settlement.js';
export {
  ensureTension, initialTension, applyTensionUpdate, advanceTensionDay,
  tensionExcluded, tensionTrend, tensionView, hasTension, guardStageWord,
  TENSION_FIELDS, TENSION_DEFAULTS,
} from './src/tension.js';
export { settlementViolations } from './src/violations.js';
export { projectVisibleState } from './src/projection.js';
export { dueInterlocks } from './src/interlocks.js';
export {
  correctionEnabled, correctionConfig, ensureCorrection, dueCorrection,
  correctionThresholds, complianceFactor, scarOf,
  CORRECTION_STAGES, CORRECTION_OUTCOMES, SCAR_MAX,
} from './src/correction.js';
export {
  TIERS, PRESSURE_LEVELS, DEFENSE_LEVELS,
  DEVIATION_CARRY, INTERLOCK_COOLDOWN_TURNS,
  receptionCharacter, hatRitualEnabled, autonomyTiersEnabled, companionsOf,
} from './src/constants.js';
export { buildReceptionPrompt, RECEPTION_SCHEMA, receptionSchema } from './src/reception.js';
export {
  CHAT_EMOTIONS, CHAT_SCHEMA, CHAT_TURN_SCHEMA, chatSchema, chatTurnSchema, buildChatPrompt,
  buildChatFastPrompt, buildChatDeepPrompt, chatCoreLines, chatDeepIndex,
  chatDeepBlocks, chatPendingDeep, MAX_CHAT_SUPPLEMENTS, applyChatSettlement,
  chatCharacters, chatConfigFor, chatRecord, chatOpeningDue, chatStoryMark,
  chatExcludedNames, isChatExcluded, hasMetCharacter, chatEligible,
  receptionPresentNames, receptionChatTargets,
  chatHasPresetPortrait, chatPortraitPrompt,
} from './src/chat.js';
export { stillOffer, stillCast, stillPrompt } from './src/stills.js';
export {
  DEFAULT_LANGUAGE, normalizeLanguage, languageOf, isDefaultLanguage,
  dictionaryKey, languageName, outputLanguageDirective,
} from './src/language.js';
export { residueOf, residueLines, sanitizeResidueTrace, RESIDUE_KEEP, RESIDUE_MERGE_AT } from './src/residue.js';
export {
  OPTIONS_SCHEMA, buildOptionsPrompt, normalizeOptions,
  chatSeqOf, optionsChatSeq, freshChatSince, optionsStale,
} from './src/options.js';
