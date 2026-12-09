import { z } from 'zod';
import { webResearchBindingWriteSchema } from '@trinity-harness/contracts';

export * from './env.js';
export {
  DEFAULT_SPEECH_STYLE,
  DEFAULT_SPEECH_PREFERENCES,
  speechPreferencesSchema,
  speechSynthesisRequestSchema,
} from '@trinity-harness/contracts';
export type { SpeechPreferences } from '@trinity-harness/contracts';
export {
  VOICE_CALL_ASR_SEGMENT_SILENCE_MS,
  VOICE_CALL_SILENCE_MS,
} from '@trinity-harness/contracts';
export * from './ids.js';
export * from './protocol.js';
export * from './usage.js';
export * from './workspace.js';
export { environmentResponseSchema } from '@trinity-harness/contracts';
export { browserPreviewSchema } from '@trinity-harness/contracts';
export type { BrowserPreview } from '@trinity-harness/contracts';
export {
  browserInteractionRequestSchema,
  browserInteractionResultSchema,
} from '@trinity-harness/contracts';
export type {
  BrowserInteractionRequest,
  BrowserInteractionResult,
  BrowserHumanAction,
  BrowserInteractionFrame,
  BrowserControlState,
} from '@trinity-harness/contracts';
export {
  scheduleDefinitionSchema,
  scheduleListSchema,
  inboxListSchema,
  nextScheduleInstant,
} from '@trinity-harness/contracts';
export type {
  ScheduleCreate,
  ScheduleDefinition,
  ScheduleRecord,
  InboxItem,
} from '@trinity-harness/contracts';

export {
  personaSchema,
  personaHistorySchema,
  personaChangeSchema,
  memoryCommandSchema,
  memorySnapshotSchema,
  topicEpisodeSchema,
  historyQuerySchema,
  recallReceiptSchema,
} from '@trinity-harness/contracts';
export type {
  Persona,
  PersonaHistory,
  PersonaChange,
  MemoryCommand,
  SavedMemory,
  MemorySnapshot,
  TopicEpisode,
  HistoryQuery,
  RecallReceipt,
} from '@trinity-harness/contracts';

export {
  sessionSummarySchema,
  sessionSummaryListSchema,
  sessionSettingsSchema,
  sessionPolicyUpdateSchema,
  sessionPolicyUpdateResponseSchema,
  historyPageSchema,
  memorySelectionsResponseSchema,
} from '@trinity-harness/contracts';
export type {
  SessionSummary,
  SessionSettings,
  HistoryPage,
  MemorySelectionsResponse,
} from '@trinity-harness/contracts';

export { promptDeliverySchema, type PromptDelivery } from '@trinity-harness/contracts';
export * from './paste.js';
export {
  attachmentUploadResponseSchema,
  type AttachmentUploadResponse,
} from '@trinity-harness/contracts';

export { attachmentUploadErrorSchema } from '@trinity-harness/contracts';

export {
  configurableToolSchema,
  toolPreferencesSchema,
  restrictTools,
  parsePermissionPolicy,
  type ToolPreferences,
} from '@trinity-harness/contracts';
export { historyPreferencesSchema, type HistoryPreferences } from '@trinity-harness/contracts';
export {
  webResearchProviderPreferenceSchema,
  webResearchSessionPreferenceSchema,
  webResearchAccountPreferenceResponseSchema,
  webResearchAccountPreferenceWriteSchema,
  webResearchSessionPreferenceResponseSchema,
  webResearchSessionPreferenceWriteSchema,
  webResearchBindingWriteSchema,
} from '@trinity-harness/contracts';
export type {
  WebResearchProviderPreference,
  WebResearchSessionPreference,
  WebResearchBinding,
} from '@trinity-harness/contracts';
export type { WebResearchUsage } from '@trinity-harness/contracts';
export const webResearchBindingSchema = webResearchBindingWriteSchema
  .pick({ connectionId: true, rateLimitGroup: true, enabled: true })
  .extend({
    tenantId: z.uuid(),
    provider: z.literal('deepseek'),
    revision: z.number().int().nonnegative(),
  })
  .strict();
export const webResearchBindingResponseSchema = z
  .object({ binding: webResearchBindingSchema.nullable() })
  .strict();

export { steeringInputSchema, type SteeringInput } from '@trinity-harness/contracts';
export {
  roleSchema,
  hasCapability,
  llmConfigurationSchema,
  llmPublishedConfigurationSchema,
  llmConfigurationStateSchema,
  llmConfigurationSaveSchema,
  llmConfigurationPublishSchema,
  llmSessionSettingsSchema,
  llmCredentialWriteSchema,
  llmActivitySchema,
} from '@trinity-harness/contracts';
export type {
  Role,
  Capability,
  LlmConfiguration,
  LlmConfigurationState,
  LlmSessionSettings,
  LlmActivity,
} from '@trinity-harness/contracts';
export {
  llmProfilesResponseSchema,
  llmSessionSettingsResponseSchema,
} from '@trinity-harness/contracts';
export type { LlmProfilesResponse, LlmSessionSettingsResponse } from '@trinity-harness/contracts';
export { llmProbeResultSchema } from '@trinity-harness/contracts';
export type { LlmProbeResult } from '@trinity-harness/contracts';
export { userSchema } from '@trinity-harness/contracts';
export type { User, UserUpdate } from '@trinity-harness/contracts';
export { llmConfigurationImpactSchema } from '@trinity-harness/contracts';
export type { LlmConfigurationImpact } from '@trinity-harness/contracts';
export { llmHealthSnapshotSchema } from '@trinity-harness/contracts';
export type { LlmHealthSnapshot } from '@trinity-harness/contracts';
export {
  llmActivityListSchema,
  llmProbeListSchema,
  llmHealthListSchema,
  llmSessionSettingsWriteSchema,
  llmProbeRequestSchema,
  userListSchema,
  userCreateSchema,
  userUpdateSchema,
  userRoleUpdateSchema,
} from '@trinity-harness/contracts';
export {
  llmProviderSettingsSchema,
  llmProviderSettingsWriteSchema,
  llmProviderSettingsResponseSchema,
  llmModelsResponseSchema,
} from '@trinity-harness/contracts';
export type {
  LlmProviderSettings,
  LlmProviderSettingsResponse,
  LlmModelReference,
  LlmModelsResponse,
} from '@trinity-harness/contracts';

export * from './attachments.js';
export {
  calendarDateSchema,
  calendarTimingSchema,
  calendarTimezoneSchema,
  calendarDefinitionSchema,
  calendarSaveSchema,
  calendarRecordSchema,
  calendarPreferencesSchema,
  calendarReminderSchema,
  calendarSnapshotSchema,
  calendarPushSubscriptionSchema,
  calendarReminderActionSchema,
  defaultCalendarPreferences,
  calendarOccurrences,
  calendarOccurrenceDate,
  nextCalendarInstant,
  calendarDateToGregorian,
  calendarDateLabel,
  chineseDate,
  calendarLocalParts,
  calendarLocalInstant,
  nextCalendarDefinitionInstant,
} from '@trinity-harness/contracts';
export type {
  CalendarDate,
  CalendarTiming,
  CalendarDefinition,
  CalendarSave,
  CalendarRecord,
  CalendarPreferences,
  CalendarSnapshot,
  CalendarReminder,
  CalendarReminderAction,
  CalendarPushSubscription,
  CalendarOccurrence,
} from '@trinity-harness/contracts';

export {
  memoryEvolutionResponseSchema,
  candidateDecisionSchema,
  factInvalidationSchema,
  memoryEvolutionPageSchema,
} from '@trinity-harness/contracts';
export type {
  MemoryEvolutionResponse,
  MemoryEvolutionPage,
  CandidateDecision,
  FactInvalidation,
  EvolutionPageQuery,
  MemoryFact,
  MemoryCandidate,
  Playbook,
} from '@trinity-harness/contracts';

export * from './telegram-settings.js';

export { renderReplyDocument } from './reply-document.js';

export {
  capabilityRequestSchema,
  capabilityDecisionSchema,
  deliveryViewSchema,
  manualSendSchema,
  messagePreviewSchema,
} from '@trinity-harness/contracts';
export type {
  CapabilityRequest,
  CapabilityDecision,
  DeliveryView,
  ManualSend,
  MessagePreview,
  MessageSource,
} from '@trinity-harness/contracts';

export { companionMemoryChangeSchema } from '@trinity-harness/contracts';
export type { CompanionMemoryChange } from '@trinity-harness/contracts';

export {
  conversationPreferencesSchema,
  type ConversationPreferences,
  type ExecutionProfile,
} from '@trinity-harness/contracts';
