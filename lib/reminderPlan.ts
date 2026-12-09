import type { ReminderTone, TaskRecurrence, TaskStatus } from './types';
import { taskGroupKey } from './taskList';
import { isOnSaoPauloDay, isOverdue, saoPauloDayRange } from './utils';

/** How far ahead a due-time reminder is scheduled. Farther occurrences wait for the next app open. */
export const REMINDER_HORIZON_MS = 14 * 24 * 60 * 60 * 1000;
export const MAX_ON_TIME_REMINDERS = 30;
export const MAX_OVERDUE_NUDGES = 12;
export const OVERDUE_NUDGE_HOUR = 9;

export type ReminderTask = {
  id: string;
  space_id: string;
  title: string;
  parent_task_id: string | null;
  recurrence: TaskRecurrence;
  status: TaskStatus;
  due_date: string | null;
  assigned_to: string | null;
  anyone_can_complete: boolean;
  reminder_enabled: boolean;
};

export type ReminderPrefs = {
  reminder_enabled: boolean;
  nudge_when_late: boolean;
  reminder_tone: ReminderTone;
};

export type PlannedReminder = {
  kind: 'on_time' | 'overdue';
  taskId: string;
  title: string;
  body: string;
  when: Date;
};

export function onTimeBody(title: string, tone: ReminderTone): string {
  return tone === 'firme' ? `${title} está na hora` : `Hora de ${title}`;
}

export function overdueBody(title: string, tone: ReminderTone): string {
  return tone === 'firme' ? `${title} está atrasada` : `${title} ainda está pendente`;
}

/** Next `hour:00` in America/Sao_Paulo that is still strictly in the future. */
export function nextSaoPauloHour(hour: number, now = new Date()): Date {
  const todayStart = new Date(saoPauloDayRange(0, now).start).getTime();
  const todayAtHour = todayStart + hour * 60 * 60 * 1000;
  if (todayAtHour > now.getTime()) return new Date(todayAtHour);
  const tomorrowStart = new Date(saoPauloDayRange(1, now).start).getTime();
  return new Date(tomorrowStart + hour * 60 * 60 * 1000);
}

function isMine(task: ReminderTask, userId: string): boolean {
  return task.assigned_to === userId || task.anyone_can_complete;
}

/**
 * Local reminders for one user.
 *
 * On-time fires at the task due date when the profile master switch and the
 * task switch are both on. Overdue fires once per series, at the next 09:00
 * in São Paulo, when "cutuco se atrasar" is on. A task due earlier today is
 * still "hoje": it is not a late nudge, and a past due time is not scheduled.
 */
export function planTaskReminders(
  tasks: readonly ReminderTask[],
  userId: string,
  prefs: ReminderPrefs,
  now = new Date(),
): PlannedReminder[] {
  const mine = tasks.filter(task => task.status === 'pending' && isMine(task, userId));
  const planned: PlannedReminder[] = [];

  if (prefs.reminder_enabled) {
    const upcoming = mine
      .filter(task => task.reminder_enabled && task.due_date)
      .map(task => ({ task, when: new Date(task.due_date as string) }))
      .filter(({ when }) => {
        const delay = when.getTime() - now.getTime();
        return delay > 0 && delay <= REMINDER_HORIZON_MS;
      })
      .sort((a, b) => a.when.getTime() - b.when.getTime())
      .slice(0, MAX_ON_TIME_REMINDERS);

    for (const { task, when } of upcoming) {
      planned.push({
        kind: 'on_time',
        taskId: task.id,
        title: 'Lembrete',
        body: onTimeBody(task.title, prefs.reminder_tone),
        when,
      });
    }
  }

  if (prefs.nudge_when_late) {
    const overdue = mine.filter(task =>
      !!task.due_date
      && isOverdue(task.due_date, now)
      && !isOnSaoPauloDay(task.due_date, 0, now),
    );
    const byGroup = new Map<string, ReminderTask>();
    for (const task of overdue) {
      const key = taskGroupKey(task);
      const current = byGroup.get(key);
      if (!current) {
        byGroup.set(key, task);
        continue;
      }
      const currentTime = new Date(current.due_date as string).getTime();
      const taskTime = new Date(task.due_date as string).getTime();
      if (taskTime > currentTime || (taskTime === currentTime && task.id > current.id)) {
        byGroup.set(key, task);
      }
    }

    const when = nextSaoPauloHour(OVERDUE_NUDGE_HOUR, now);
    const chosen = [...byGroup.values()]
      .sort((a, b) => new Date(a.due_date as string).getTime() - new Date(b.due_date as string).getTime())
      .slice(0, MAX_OVERDUE_NUDGES);

    for (const task of chosen) {
      planned.push({
        kind: 'overdue',
        taskId: task.id,
        title: 'Atrasada',
        body: overdueBody(task.title, prefs.reminder_tone),
        when,
      });
    }
  }

  return planned;
}
