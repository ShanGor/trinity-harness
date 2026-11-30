import {
  webResearchProviderPreferenceSchema,
  type SessionEvent,
  type WebResearchProviderPreference,
  type WebResearchSessionPreference,
} from '@trinity-harness/contracts';

/** Historical accounts and missing session overrides never opt into API disclosure. */
export const DEFAULT_WEB_RESEARCH_PREFERENCE = 'browser' as const;

export function normalizeWebResearchProviderPreference(
  value: unknown,
): WebResearchProviderPreference {
  const parsed = webResearchProviderPreferenceSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_WEB_RESEARCH_PREFERENCE;
}

export function projectWebResearchSessionPreference(
  events: readonly SessionEvent[],
): WebResearchSessionPreference {
  return (
    events.findLast((event) => event.type === 'web/research_preference')?.preference ?? 'inherit'
  );
}

export function resolveWebResearchPreference(
  accountDefault: WebResearchProviderPreference | null | undefined,
  sessionOverride: WebResearchSessionPreference = 'inherit',
): WebResearchProviderPreference {
  const account = normalizeWebResearchProviderPreference(accountDefault);
  return sessionOverride === 'inherit' ? account : sessionOverride;
}

export function resolveWebResearchSessionPreference(
  accountDefault: WebResearchProviderPreference | null | undefined,
  events: readonly SessionEvent[],
): {
  preference: WebResearchSessionPreference;
  accountDefault: WebResearchProviderPreference;
  effective: WebResearchProviderPreference;
} {
  const account = normalizeWebResearchProviderPreference(accountDefault);
  const preference = projectWebResearchSessionPreference(events);
  return {
    preference,
    accountDefault: account,
    effective: resolveWebResearchPreference(account, preference),
  };
}
