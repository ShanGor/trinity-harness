import { describe, expect, it } from 'vitest';
import {
  sessionEventSchema,
  toolPreferencesSchema,
  type SessionEvent,
} from '@trinity-harness/contracts';
import {
  normalizeWebResearchProviderPreference,
  projectWebResearchSessionPreference,
  resolveWebResearchPreference,
  resolveWebResearchSessionPreference,
} from '../src/web-research-preference.js';

const created: SessionEvent = {
  type: 'session/created',
  eventId: crypto.randomUUID(),
  at: new Date().toISOString(),
  workspaceUri: '/workspace',
};

describe('web research preference resolution', () => {
  it('keeps missing and unrecognized historical account values on Browser', () => {
    expect(normalizeWebResearchProviderPreference(undefined)).toBe('browser');
    expect(normalizeWebResearchProviderPreference('legacy-provider')).toBe('browser');
    expect(resolveWebResearchPreference(undefined)).toBe('browser');
    expect(projectWebResearchSessionPreference([created])).toBe('inherit');
  });

  it('applies only the latest session override and supports inherit', () => {
    const events: SessionEvent[] = [
      created,
      {
        type: 'web/research_preference',
        eventId: crypto.randomUUID(),
        at: new Date().toISOString(),
        operationId: crypto.randomUUID(),
        preference: 'api',
      },
      {
        type: 'web/research_preference',
        eventId: crypto.randomUUID(),
        at: new Date().toISOString(),
        operationId: crypto.randomUUID(),
        preference: 'inherit',
      },
    ];
    expect(resolveWebResearchSessionPreference('auto', events)).toEqual({
      preference: 'inherit',
      accountDefault: 'auto',
      effective: 'auto',
    });
    expect(resolveWebResearchPreference('browser', 'api')).toBe('api');
  });

  it('validates the additive event without expanding strict legacy tool preferences', () => {
    const event = {
      type: 'web/research_preference',
      eventId: crypto.randomUUID(),
      at: new Date().toISOString(),
      operationId: crypto.randomUUID(),
      preference: 'browser',
    };
    expect(sessionEventSchema.parse(event)).toMatchObject(event);
    expect(
      toolPreferencesSchema.safeParse({ disabledTools: [], webResearchProvider: 'api' }).success,
    ).toBe(false);
  });
});
