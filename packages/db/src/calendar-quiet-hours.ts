import {
  calendarLocalInstant,
  calendarLocalParts,
  type CalendarPreferences,
} from '@trinity-harness/contracts';

export function quietUntil(at: Date, prefs: CalendarPreferences): string | null {
  const local = calendarLocalParts(at, prefs.timezone);
  const quiet = prefs.quietHours;
  if (
    quiet &&
    quiet.startHour !== quiet.endHour &&
    (quiet.startHour < quiet.endHour
      ? local.hour >= quiet.startHour && local.hour < quiet.endHour
      : local.hour >= quiet.startHour || local.hour < quiet.endHour)
  ) {
    let date = local.date;
    if (quiet.startHour > quiet.endHour && local.hour >= quiet.startHour)
      date = new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
    const resume = calendarLocalInstant(date, quiet.endHour, 0, prefs.timezone);
    return resume?.toISOString() ?? new Date(at.getTime() + 3600000).toISOString();
  }
  return null;
}
