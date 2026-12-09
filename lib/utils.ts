import { format, formatDistanceToNow, isToday, isBefore, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import type { TaskPriority } from './types';

export function priorityLabel(priority: TaskPriority) {
  if (priority === 'baixa') return 'Baixa';
  if (priority === 'alta') return 'Alta';
  return 'Média';
}

export function formatDate(date: string | Date): string {
  const d = typeof date === 'string' ? parseISO(date) : date;
  return format(d, "d 'de' MMMM", { locale: ptBR });
}

export function formatTime(date: string | Date): string {
  const d = typeof date === 'string' ? parseISO(date) : date;
  return format(d, 'HH:mm', { locale: ptBR });
}

export function formatDateTime(date: string | Date): string {
  const d = typeof date === 'string' ? parseISO(date) : date;
  if (isToday(d)) {
    return `Hoje, ${formatTime(d)}`;
  }
  return `${formatDate(d)}, ${formatTime(d)}`;
}

export function formatRelativeTime(date: string | Date): string {
  const d = typeof date === 'string' ? parseISO(date) : date;
  return formatDistanceToNow(d, { addSuffix: true, locale: ptBR });
}

export function isOverdue(dueDate: string | null, now = new Date()): boolean {
  if (!dueDate) return false;
  return isBefore(parseISO(dueDate), now);
}

export function getInitials(name: string | null): string {
  if (!name) return '?';
  const parts = name.trim().split(' ');
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function generateInviteCode(): string {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

export function saoPauloDayRange(dayOffset = 0, now = new Date()) {
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = Number(dateParts.find(part => part.type === 'year')?.value);
  const month = Number(dateParts.find(part => part.type === 'month')?.value);
  const day = Number(dateParts.find(part => part.type === 'day')?.value);
  const startMs = Date.UTC(year, month - 1, day + dayOffset) + 3 * 60 * 60 * 1000;
  const endMs = Date.UTC(year, month - 1, day + dayOffset + 1) + 3 * 60 * 60 * 1000;
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
  };
}

export function isOnSaoPauloDay(date: string | null, dayOffset: number, now = new Date()) {
  if (!date) return false;
  const { start, end } = saoPauloDayRange(dayOffset, now);
  const time = new Date(date).getTime();
  return time >= new Date(start).getTime() && time < new Date(end).getTime();
}

export function saoPauloDayLabel(dayOffset: number) {
  if (dayOffset === 0) return 'Hoje';
  if (dayOffset === -1) return 'Ontem';
  if (dayOffset === 1) return 'Amanhã';
  const { start } = saoPauloDayRange(dayOffset);
  const label = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(start));
  return label.charAt(0).toUpperCase() + label.slice(1);
}
