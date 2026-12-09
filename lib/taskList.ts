import type { TaskRecurrence, TaskStatus } from './types';
import { isOnSaoPauloDay, isOverdue } from './utils';

export type ListedTask = {
  id: string;
  space_id: string;
  title: string;
  parent_task_id: string | null;
  recurrence: TaskRecurrence;
  status: TaskStatus;
  due_date: string | null;
  assigned_to?: string | null;
  anyone_can_complete?: boolean;
  assigned_profile?: { full_name: string | null } | null;
};

/**
 * Identity of "the same task" in a pending list.
 *
 * Recurring occurrences are one series: each child stores parent_task_id
 * pointing at the root, and the root (parent_task_id null, recurrence other
 * than nao_repete) uses its own id. That is the same key the database uses
 * in create_recurring_tasks / materialize_task_occurrences.
 *
 * A task with no series link falls back to the space plus the normalized
 * title, so duplicate one-off chores still collapse.
 */
export function taskGroupKey(task: Pick<ListedTask, 'id' | 'space_id' | 'title' | 'parent_task_id' | 'recurrence'>): string {
  if (task.parent_task_id) return `series:${task.parent_task_id}`;
  if (task.recurrence !== 'nao_repete') return `series:${task.id}`;
  const title = task.title.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
  return `title:${task.space_id}:${title}`;
}

/** Name to confirm, when this pending task belongs to somebody else. */
export function otherAssigneeName(
  task: Pick<ListedTask, 'assigned_to' | 'anyone_can_complete'> & {
    assigned_profile?: { full_name: string | null } | null;
  },
  currentUserId: string | null | undefined,
): string | null {
  if (task.anyone_can_complete) return null;
  if (!task.assigned_to) return null;
  if (currentUserId && task.assigned_to === currentUserId) return null;
  const name = task.assigned_profile?.full_name?.trim();
  return name || 'outra pessoa';
}

function isPendingOverdue(task: ListedTask, now = new Date()): boolean {
  return task.status === 'pending'
    && !!task.due_date
    && isOverdue(task.due_date, now)
    && !isOnSaoPauloDay(task.due_date, 0, now);
}

function isPendingToday(task: ListedTask, now = new Date()): boolean {
  return task.status === 'pending' && (!task.due_date || isOnSaoPauloDay(task.due_date, 0, now));
}

/**
 * One overdue card per series: the occurrence whose due date is the closest
 * before today in São Paulo. Older overdue copies stay hidden. When that
 * overdue card is shown, today's pending occurrence of the same series is
 * hidden too. Dismissing the visible overdue card brings today back and does
 * not reveal an older duplicate.
 */
export function listPendingTasks<T extends ListedTask>(
  tasks: T[],
  dismissedOverdueIds: readonly string[],
  now = new Date(),
) {
  const dismissed = new Set(dismissedOverdueIds);
  const overdueCandidates = tasks.filter(task => isPendingOverdue(task, now));
  const byGroup = new Map<string, T[]>();

  for (const task of overdueCandidates) {
    const key = taskGroupKey(task);
    const group = byGroup.get(key);
    if (group) group.push(task);
    else byGroup.set(key, [task]);
  }

  const overdue: T[] = [];
  const groupsWithVisibleOverdue = new Set<string>();

  for (const [key, group] of byGroup) {
    const representative = group.reduce((best, task) => {
      const bestTime = new Date(best.due_date!).getTime();
      const taskTime = new Date(task.due_date!).getTime();
      if (taskTime !== bestTime) return taskTime > bestTime ? task : best;
      return task.id > best.id ? task : best;
    });
    if (dismissed.has(representative.id)) continue;
    overdue.push(representative);
    groupsWithVisibleOverdue.add(key);
  }

  overdue.sort((a, b) => new Date(a.due_date!).getTime() - new Date(b.due_date!).getTime());

  const visibleOverdueIds = new Set(overdue.map(task => task.id));
  const hiddenPendingIds = new Set<string>();

  for (const task of tasks) {
    if (task.status !== 'pending') continue;
    const key = taskGroupKey(task);
    if (isPendingOverdue(task, now) && !visibleOverdueIds.has(task.id)) {
      hiddenPendingIds.add(task.id);
    }
    if (groupsWithVisibleOverdue.has(key) && isPendingToday(task, now)) {
      hiddenPendingIds.add(task.id);
    }
  }

  return { overdue, hiddenPendingIds };
}
