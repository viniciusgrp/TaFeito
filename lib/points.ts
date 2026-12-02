export function parseCustomPoints(value: string): number | null | 'invalid' {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return 'invalid';
  const points = Number(trimmed);
  if (points < 1) return 'invalid';
  return points;
}

export function startOfWeekSaoPauloIso(now = new Date()): string {
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
  }).format(now);
  const dayIndex: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const year = Number(dateParts.find(part => part.type === 'year')?.value);
  const month = Number(dateParts.find(part => part.type === 'month')?.value);
  const day = Number(dateParts.find(part => part.type === 'day')?.value);
  const sundayUtc = Date.UTC(year, month - 1, day - (dayIndex[weekday] ?? 0));
  return new Date(sundayUtc + 3 * 60 * 60 * 1000).toISOString();
}

export function saoPauloWeekRange(now = new Date()) {
  const start = startOfWeekSaoPauloIso(now);
  const end = new Date(new Date(start).getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  return { start, end };
}
