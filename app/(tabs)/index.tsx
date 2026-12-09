import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl, Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useNavigation, useRouter } from 'expo-router';
import { sessionUserId, supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import { confirmCompleteTask } from '../../lib/confirmComplete';
import { syncNotifications } from '../../lib/notifications';
import { listPendingTasks } from '../../lib/taskList';
import { formatDate, formatTime, isOnSaoPauloDay, isOverdue, priorityLabel, saoPauloDayLabel, saoPauloDayRange } from '../../lib/utils';
import Card from '../../components/Card';
import Avatar from '../../components/Avatar';
import type { Task, SpaceMember, TaskPriority } from '../../lib/types';

const DAY_STEP = 7;
const DAY_LIMIT = 120;
const INITIAL_DAYS = 14;

export default function HojeScreen() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [spaceMember, setSpaceMember] = useState<SpaceMember | null>(null);
  const [dismissedOverdue, setDismissedOverdue] = useState<string[]>([]);
  const [dayCount, setDayCount] = useState(INITIAL_DAYS);
  const canLoadMore = useRef(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const router = useRouter();
  const navigation = useNavigation();
  const firstName = spaceMember?.profile?.full_name?.trim().split(/\s+/)[0];
  const greeting = firstName ? `Olá ${firstName}` : 'Olá';

  useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: greeting });
  }, [navigation, greeting]);

  const loadData = async () => {
    const userId = await sessionUserId();
    if (!userId) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const stored = await AsyncStorage.getItem(`dismissed-overdue:${userId}`);
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) setDismissedOverdue(parsed.filter(item => typeof item === 'string'));
      } catch {
        setDismissedOverdue([]);
      }
    }

    const { data: memberData } = await supabase
      .from('space_members')
      .select('*, profile:profiles(*)')
      .eq('user_id', userId)
      .order('joined_at', { ascending: false })
      .limit(1)
      .single();

    if (!memberData) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    setSpaceMember(memberData);

    const { data: tasksData } = await supabase
      .from('tasks')
      .select('*, assigned_profile:profiles!tasks_assigned_to_fkey(*), completed_profile:profiles!tasks_completed_by_fkey(*)')
      .eq('space_id', memberData.space_id)
      .in('status', ['pending', 'completed'])
      .order('due_date', { ascending: true });

    if (tasksData) {
      setTasks(tasksData);
    }

    syncNotifications();
    setLoading(false);
    setRefreshing(false);
  };

  useEffect(() => {
    loadData();
  }, []);

  const requestComplete = (taskId: string) => {
    const task = tasks.find(item => item.id === taskId);
    if (!task) return;
    confirmCompleteTask(task, spaceMember?.user_id, () => handleCompleteTask(taskId));
  };

  const handleCompleteTask = async (taskId: string) => {
    const { data: completionId, error } = await supabase
      .rpc('complete_task', {
        p_task_id: taskId,
        p_photo_path: null
      });

    if (error) {
      Alert.alert('Erro', error.message || 'Não foi possível completar a tarefa');
    } else if (completionId) {
      loadData();
    }
  };

  const handleUndoTask = (taskId: string) => {
    Alert.alert('Marcar como não feita', 'Os pontos dessa conclusão serão retirados.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Desfazer',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.rpc('uncomplete_task', { p_task_id: taskId });
          if (error) {
            Alert.alert('Erro', error.message || 'Não foi possível desfazer');
            return;
          }
          loadData();
        },
      },
    ]);
  };

  const dismissOverdue = (taskId: string) => {
    const userId = spaceMember?.user_id;
    setDismissedOverdue(current => {
      if (current.includes(taskId)) return current;
      const next = [...current, taskId];
      if (userId) AsyncStorage.setItem(`dismissed-overdue:${userId}`, JSON.stringify(next));
      return next;
    });
  };

  const onRefresh = () => {
    setRefreshing(true);
    loadData();
  };

  const { overdue, hiddenPendingIds } = listPendingTasks(tasks, dismissedOverdue);
  const todayPending = tasks.filter(task =>
    task.status === 'pending'
    && (!task.due_date || isOnSaoPauloDay(task.due_date, 0))
    && !hiddenPendingIds.has(task.id)
  );
  const todayDone = tasks.filter(task => task.status === 'completed' && !!task.completed_at && isOnSaoPauloDay(task.completed_at, 0));
  const feitosHoje = `${todayDone.length}/${todayPending.length + todayDone.length}`;
  const days = Array.from({ length: dayCount }, (_, offset) => offset);

  const tasksForDay = (offset: number) => {
    const pending = tasks.filter(task => {
      if (task.status !== 'pending' || hiddenPendingIds.has(task.id)) return false;
      if (!task.due_date) return offset === 0;
      return isOnSaoPauloDay(task.due_date, offset);
    });
    const completed = tasks.filter(task =>
      task.status === 'completed' && !!task.completed_at && isOnSaoPauloDay(task.completed_at, offset)
    );
    return [...pending, ...completed];
  };

  if (loading) {
    return (
      <View style={styles.container}>
        <Text style={styles.loadingText}>Carregando...</Text>
      </View>
    );
  }

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.content}
      data={days}
      keyExtractor={offset => String(offset)}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      onScrollBeginDrag={() => { canLoadMore.current = true; }}
      onEndReached={() => {
        if (!canLoadMore.current) return;
        setDayCount(current => Math.min(current + DAY_STEP, DAY_LIMIT));
      }}
      onEndReachedThreshold={0.4}
      ListHeaderComponent={
        <View>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.subtitle}>Próximos dias</Text>
              <Text style={styles.date}>{formatDate(new Date(saoPauloDayRange(0).start))}</Text>
            </View>
            <TouchableOpacity style={styles.addButton} onPress={() => router.push('/task/new')}>
              <Text style={styles.addButtonText}>+</Text>
            </TouchableOpacity>
          </View>

          <Card style={styles.statsCard}>
            <View style={styles.statsRow}>
              <View style={styles.stat}>
                <Text style={styles.statIcon}>🪙</Text>
                <View>
                  <Text style={styles.statValue}>{spaceMember?.points || 0} fam.</Text>
                  <Text style={styles.statLabel}>{spaceMember?.personal_points || 0} pessoal</Text>
                </View>
              </View>
              <View style={styles.stat}>
                <Text style={styles.statIcon}>🔥</Text>
                <View>
                  <Text style={styles.statValue}>{spaceMember?.current_streak || 0} dias</Text>
                  <Text style={styles.statLabel}>sequência</Text>
                </View>
              </View>
              <TouchableOpacity style={styles.stat} onPress={() => router.push('/historico')}>
                <Text style={styles.statValue}>{feitosHoje}</Text>
                <Text style={styles.statLabel}>feitos hoje</Text>
              </TouchableOpacity>
            </View>
          </Card>

          {overdue.length > 0 && (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, styles.overdueTitle]}>Atrasadas</Text>
              {overdue.map(task => (
                <TaskCard
                  key={task.id}
                  task={task}
                  onComplete={requestComplete}
                  onUndo={handleUndoTask}
                  onDismiss={() => dismissOverdue(task.id)}
                  isOverdue
                />
              ))}
            </View>
          )}
        </View>
      }
      renderItem={({ item: offset }) => {
        const dayTasks = tasksForDay(offset);
        return (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{saoPauloDayLabel(offset)}</Text>
            <Text style={styles.sectionDate}>{formatDate(new Date(saoPauloDayRange(offset).start))}</Text>
            {dayTasks.length === 0 ? (
              <Text style={styles.emptyLine}>Nenhuma tarefa</Text>
            ) : (
              dayTasks.map(task => (
                <TaskCard
                  key={task.id}
                  task={task}
                  onComplete={requestComplete}
                  onUndo={handleUndoTask}
                  isOverdue={task.status !== 'completed' && Boolean(task.due_date && isOverdue(task.due_date))}
                />
              ))
            )}
          </View>
        );
      }}
    />
  );
}

function TaskCard({
  task,
  onComplete,
  onUndo,
  onDismiss,
  isOverdue = false,
}: {
  task: Task;
  onComplete: (id: string) => void;
  onUndo: (id: string) => void;
  onDismiss?: () => void;
  isOverdue?: boolean;
}) {
  const router = useRouter();
  const done = task.status === 'completed';
  const completedBy = done ? task.completed_profile : null;

  return (
    <TouchableOpacity onPress={() => router.push(`/task/${task.id}`)}>
      <Card style={[styles.taskCard, isOverdue && styles.overdueCard, done && styles.doneCard]}>
        <View style={styles.taskHeader}>
          <Text style={[styles.taskTitle, done && styles.taskTitleDone]}>{task.title}</Text>
          {onDismiss ? (
            <TouchableOpacity style={styles.dismissButton} onPress={onDismiss} hitSlop={8}>
              <Text style={styles.dismissText}>×</Text>
            </TouchableOpacity>
          ) : null}
          {done ? (
            <TouchableOpacity style={styles.doneBadge} onPress={() => onUndo(task.id)}>
              <Text style={styles.doneBadgeText}>✓</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.completeButton} onPress={() => onComplete(task.id)}>
              <Text style={styles.completeButtonText}>Fiz</Text>
            </TouchableOpacity>
          )}
        </View>

        {task.description ? (
          <Text style={styles.taskDescription} numberOfLines={2}>{task.description}</Text>
        ) : null}

        <View style={styles.taskInfo}>
          <Text style={styles.taskType}>{task.type === 'casa' ? 'Casa' : 'Pessoal'}</Text>
          <View style={[styles.priorityBadge, priorityStyle(task.priority)]}>
            <Text style={styles.priorityText}>{priorityLabel(task.priority)}</Text>
          </View>
        </View>

        <View style={styles.taskFooter}>
          <View style={styles.assigneeRow}>
            {completedBy ? (
              <>
                <Avatar
                  name={completedBy.full_name}
                  size={32}
                  color={completedBy.avatar_color}
                  avatarPath={completedBy.avatar_path}
                />
                <Text style={styles.assigneeName}>{completedBy.full_name || 'Alguém'}</Text>
              </>
            ) : task.anyone_can_complete ? (
              <>
                <Avatar name="?" size={32} color={COLORS.lightGray} />
                <Text style={styles.assigneeName}>Qualquer um</Text>
              </>
            ) : task.assigned_profile ? (
              <>
                <Avatar
                  name={task.assigned_profile.full_name}
                  size={32}
                  color={task.assigned_profile.avatar_color}
                  avatarPath={task.assigned_profile.avatar_path}
                />
                <Text style={styles.assigneeName}>{task.assigned_profile.full_name}</Text>
              </>
            ) : null}
          </View>

          {task.due_date && (
            <View style={styles.timeRow}>
              <Text style={styles.timeIcon}>🕐</Text>
              <Text style={[styles.timeText, isOverdue && styles.overdueText]}>
                {formatTime(task.due_date)}
              </Text>
            </View>
          )}
        </View>

        {isOverdue && task.assigned_profile && (
          <View style={styles.overdueNotice}>
            <Text style={styles.overdueNoticeText}>
              {task.assigned_profile.full_name} atrasada desde ontem
            </Text>
          </View>
        )}
      </Card>
    </TouchableOpacity>
  );
}

function priorityStyle(priority: TaskPriority) {
  if (priority === 'baixa') return styles.priorityBaixa;
  if (priority === 'alta') return styles.priorityAlta;
  return styles.priorityMedia;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  loadingText: {
    textAlign: 'center',
    marginTop: 48,
    fontSize: 16,
    color: COLORS.gray,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    gap: 12,
  },
  headerText: {
    flex: 1,
  },
  subtitle: {
    fontSize: 28,
    fontWeight: 'bold',
    color: COLORS.ink,
  },
  date: {
    fontSize: 14,
    color: COLORS.gray,
    marginTop: 2,
  },
  addButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButtonText: {
    fontSize: 28,
    color: COLORS.white,
    fontWeight: 'bold',
  },
  statsCard: {
    marginBottom: 24,
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  stat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statIcon: {
    fontSize: 24,
  },
  statValue: {
    fontSize: 16,
    fontWeight: 'bold',
    color: COLORS.ink,
  },
  statLabel: {
    fontSize: 12,
    color: COLORS.gray,
  },
  section: {
    marginBottom: 24,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: COLORS.ink,
  },
  overdueTitle: {
    marginBottom: 12,
  },
  sectionDate: {
    fontSize: 13,
    color: COLORS.gray,
    marginBottom: 12,
    marginTop: 2,
  },
  taskCard: {
    marginBottom: 12,
  },
  overdueCard: {
    borderLeftWidth: 4,
    borderLeftColor: COLORS.primary,
  },
  taskHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  taskTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: COLORS.ink,
    flex: 1,
    marginRight: 12,
  },
  taskTitleDone: {
    color: COLORS.gray,
    textDecorationLine: 'line-through',
  },
  taskDescription: {
    fontSize: 14,
    color: COLORS.gray,
    marginBottom: 8,
  },
  doneCard: {
    opacity: 0.85,
  },
  dismissButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  dismissText: {
    fontSize: 24,
    lineHeight: 26,
    color: COLORS.gray,
    fontWeight: '600',
  },
  doneBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: COLORS.success,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneBadgeText: {
    color: COLORS.white,
    fontSize: 18,
    fontWeight: '700',
  },
  completeButton: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
  },
  completeButtonText: {
    color: COLORS.white,
    fontSize: 14,
    fontWeight: '600',
  },
  taskInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
    gap: 8,
  },
  taskType: {
    fontSize: 14,
    color: COLORS.gray,
  },
  priorityBadge: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  priorityBaixa: {
    backgroundColor: COLORS.lightGray,
  },
  priorityMedia: {
    backgroundColor: '#FDE68A',
  },
  priorityAlta: {
    backgroundColor: '#FECACA',
  },
  priorityText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.ink,
  },
  taskFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  assigneeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  assigneeName: {
    fontSize: 14,
    color: COLORS.ink,
    flexShrink: 1,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  timeIcon: {
    fontSize: 16,
  },
  timeText: {
    fontSize: 14,
    color: COLORS.ink,
  },
  overdueText: {
    color: COLORS.primary,
    fontWeight: '600',
  },
  overdueNotice: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.lightGray,
  },
  overdueNoticeText: {
    fontSize: 12,
    color: COLORS.primary,
  },
  emptyLine: {
    fontSize: 14,
    color: COLORS.gray,
    marginTop: 8,
  },
});
