import React, { useEffect, useLayoutEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, Alert } from 'react-native';
import { useNavigation, useRouter } from 'expo-router';
import { sessionUserId, supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import { formatDate, formatTime, isOnSaoPauloDay, isOverdue, saoPauloDayLabel, saoPauloDayRange } from '../../lib/utils';
import Card from '../../components/Card';
import Avatar from '../../components/Avatar';
import type { Task, SpaceMember, Profile } from '../../lib/types';

export default function HojeScreen() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [spaceMember, setSpaceMember] = useState<SpaceMember | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [dayOffset, setDayOffset] = useState(0);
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

    setLoading(false);
    setRefreshing(false);
  };

  useEffect(() => {
    loadData();
  }, []);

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

  const onRefresh = () => {
    setRefreshing(true);
    loadData();
  };

  const previousDaysLate = dayOffset === 0
    ? tasks.filter(task => task.status === 'pending' && task.due_date && isOverdue(task.due_date) && !isOnSaoPauloDay(task.due_date, 0))
    : [];
  const pendingOnDay = tasks.filter(task => {
    if (task.status !== 'pending') return false;
    if (!task.due_date) return dayOffset === 0;
    return isOnSaoPauloDay(task.due_date, dayOffset);
  });
  const completedOnDay = tasks.filter(task =>
    task.status === 'completed' && !!task.completed_at && isOnSaoPauloDay(task.completed_at, dayOffset)
  );
  const dayTasks = [...pendingOnDay, ...completedOnDay];
  const todayPending = tasks.filter(task => task.status === 'pending' && (!task.due_date || isOnSaoPauloDay(task.due_date, 0)));
  const todayDone = tasks.filter(task => task.status === 'completed' && !!task.completed_at && isOnSaoPauloDay(task.completed_at, 0));
  const feitosHoje = `${todayDone.length}/${todayPending.length + todayDone.length}`;

  if (loading) {
    return (
      <View style={styles.container}>
        <Text style={styles.loadingText}>Carregando...</Text>
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <View style={styles.header}>
        <View style={styles.dayRow}>
          <View style={styles.addSpacer} />
          <TouchableOpacity style={styles.dayButton} onPress={() => setDayOffset(current => current - 1)}>
            <Text style={styles.dayButtonText}>‹</Text>
          </TouchableOpacity>
          <View style={styles.dayLabelWrap}>
            <Text style={styles.subtitle}>{saoPauloDayLabel(dayOffset)}</Text>
          </View>
          <TouchableOpacity style={styles.dayButton} onPress={() => setDayOffset(current => current + 1)}>
            <Text style={styles.dayButtonText}>›</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.addButton}
            onPress={() => router.push('/task/new')}
          >
            <Text style={styles.addButtonText}>+</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.date}>
          {formatDate(new Date(saoPauloDayRange(dayOffset).start))}
        </Text>
        {dayOffset !== 0 ? (
          <TouchableOpacity onPress={() => setDayOffset(0)}>
            <Text style={styles.todayLink}>Voltar para hoje</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <Card style={styles.statsCard}>
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statIcon}>🪙</Text>
            <Text style={styles.statValue}>{spaceMember?.points || 0} pts</Text>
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

      {previousDaysLate.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Atrasadas</Text>
          {previousDaysLate.map(task => (
            <TaskCard
              key={task.id}
              task={task}
              onComplete={handleCompleteTask}
              onUndo={handleUndoTask}
              isOverdue
            />
          ))}
        </View>
      )}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{dayOffset === 0 ? 'Para hoje' : 'Neste dia'}</Text>
        {dayTasks.length === 0 ? (
          <Card style={styles.emptyCard}>
            <Text style={styles.emptyText}>
              {dayOffset === 0 ? 'Nenhuma tarefa para hoje 🎉' : 'Nenhuma tarefa neste dia'}
            </Text>
          </Card>
        ) : (
          dayTasks.map(task => (
            <TaskCard
              key={task.id}
              task={task}
              onComplete={handleCompleteTask}
              onUndo={handleUndoTask}
              isOverdue={task.status !== 'completed' && Boolean(task.due_date && isOverdue(task.due_date))}
            />
          ))
        )}
      </View>
    </ScrollView>
  );
}

function TaskCard({ task, onComplete, onUndo, isOverdue = false }: { task: Task; onComplete: (id: string) => void; onUndo: (id: string) => void; isOverdue?: boolean }) {
  const router = useRouter();
  const done = task.status === 'completed';
  
  return (
    <TouchableOpacity onPress={() => router.push(`/task/${task.id}`)}>
      <Card style={[styles.taskCard, isOverdue && styles.overdueCard, done && styles.doneCard]}>
        <View style={styles.taskHeader}>
          <Text style={[styles.taskTitle, done && styles.taskTitleDone]}>{task.title}</Text>
          {done ? (
            <TouchableOpacity style={styles.doneBadge} onPress={() => onUndo(task.id)}>
              <Text style={styles.doneBadgeText}>✓</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.completeButton}
              onPress={() => onComplete(task.id)}
            >
              <Text style={styles.completeButtonText}>Fiz</Text>
            </TouchableOpacity>
          )}
        </View>
        
        <View style={styles.taskInfo}>
          <Text style={styles.taskType}>{task.type === 'casa' ? 'Casa' : 'Pessoal'}</Text>
        </View>

        <View style={styles.taskFooter}>
          <View style={styles.assigneeRow}>
            {task.anyone_can_complete ? (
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
    marginBottom: 16,
  },
  subtitle: {
    fontSize: 28,
    fontWeight: 'bold',
    color: COLORS.ink,
    textAlign: 'center',
  },
  date: {
    fontSize: 14,
    color: COLORS.gray,
    marginTop: 2,
    textAlign: 'center',
  },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  addSpacer: {
    width: 48,
  },
  dayButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayButtonText: {
    fontSize: 32,
    lineHeight: 36,
    color: COLORS.ink,
  },
  dayLabelWrap: {
    flex: 1,
    alignItems: 'center',
  },
  todayLink: {
    marginTop: 4,
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.primary,
    textAlign: 'center',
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
    fontSize: 18,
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
    marginBottom: 12,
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
  doneCard: {
    opacity: 0.85,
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
    marginBottom: 12,
  },
  taskType: {
    fontSize: 14,
    color: COLORS.gray,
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
  },
  assigneeName: {
    fontSize: 14,
    color: COLORS.ink,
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
  emptyCard: {
    padding: 24,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 16,
    color: COLORS.gray,
  },
});
