import type { TaskRecurrence } from './types';

export function recurrenceFields(recurrence: TaskRecurrence, days: string) {
  if (recurrence !== 'personalizada') {
    return { recurrence, recurrence_interval: null as number | null };
  }
  if (!/^\d+$/.test(days.trim())) return null;
  const interval = Number(days.trim());
  if (interval < 1 || interval > 365) return null;
  return { recurrence, recurrence_interval: interval };
}
