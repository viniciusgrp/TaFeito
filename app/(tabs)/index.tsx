import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import { formatDate, formatTime, isOverdue } from '../../lib/utils';
import Card from '../../components/Card';
import Avatar from '../../components/Avatar';
import type { Task, SpaceMember, Profile } from '../../lib/types';

export default function HojeScreen() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [spaceMember, setSpaceMember] = useState<SpaceMember | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const router = useRouter();

  const loadData = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: memberData } = await supabase
      .from('space_members')
      .select('*, profile:profiles(*)')
      .eq('user_id', user.id)
      .order('joined_at', { ascending: false })
      .limit(1)
      .single();

    if (memberData) {
      setSpaceMember(memberData);

      // Fetch pending tasks
      const { data: tasksData } = await supabase
        .from('tasks')
        .select('*, assigned_profile:profiles!tasks_assigned_to_fkey(*), completed_profile:profiles!tasks_completed_by_fkey(*)')
        .eq('space_id', memberData.space_id)
        .eq('status', 'pending')
        .order('due_date', { ascending: true });

      if (tasksData) {
        setTasks(tasksData);
      }

      // P1-8: Count today's completed tasks (device local timezone)
      // This uses the user's device timezone, which is appropriate for mobile UI
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const todayEnd = new Date();
      todayEnd.setHours(23, 59, 59, 999);

      const { count } = await supabase
        .from('task_completions')
        .select('*', { count: 'exact', head: true })
        .eq('space_id', memberData.space_id)
        .eq('completed_by', user.id)
        .gte('completed_at', todayStart.toISOString())
        .lte('completed_at', todayEnd.toISOString());

      setCompletedToday(count || 0);
    }

    setLoading(false);
    setRefreshing(false);
  };

  const [completedToday, setCompletedToday] = useState(0);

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

  const onRefresh = () => {
    setRefreshing(true);
    loadData();
  };

  const overdueTasks = tasks.filter(t => t.due_date && isOverdue(t.due_date));
  const todayTasks = tasks.filter(t => !t.due_date || !isOverdue(t.due_date));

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
        <Text style={styles.greeting}>Olá</Text>
        <Text style={styles.subtitle}>Hoje</Text>
        <Text style={styles.date}>{formatDate(new Date())}</Text>

        <TouchableOpacity
          style={styles.addButton}
          onPress={() => router.push('/task/new')}
        >
          <Text style={styles.addButtonText}>+</Text>
        </TouchableOpacity>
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
          <View style={styles.stat}>
            <Text style={styles.statValue}>{completedToday}/{tasks.length}</Text>
            <Text style={styles.statLabel}>feitos hoje</Text>
          </View>
        </View>
      </Card>

      {overdueTasks.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Atrasadas</Text>
          {overdueTasks.map(task => (
            <TaskCard
              key={task.id}
              task={task}
              onComplete={handleCompleteTask}
              isOverdue
            />
          ))}
        </View>
      )}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Para hoje</Text>
        {todayTasks.length === 0 ? (
          <Card style={styles.emptyCard}>
            <Text style={styles.emptyText}>Nenhuma tarefa para hoje 🎉</Text>
          </Card>
        ) : (
          todayTasks.map(task => (
            <TaskCard
              key={task.id}
              task={task}
              onComplete={handleCompleteTask}
            />
          ))
        )}
      </View>
    </ScrollView>
  );
}

function TaskCard({ task, onComplete, isOverdue = false }: { task: Task; onComplete: (id: string) => void; isOverdue?: boolean }) {
  const router = useRouter();
  
  return (
    <TouchableOpacity onPress={() => router.push(`/task/${task.id}`)}>
      <Card style={[styles.taskCard, isOverdue && styles.overdueCard]}>
        <View style={styles.taskHeader}>
          <Text style={styles.taskTitle}>{task.title}</Text>
          <TouchableOpacity
            style={styles.completeButton}
            onPress={() => onComplete(task.id)}
          >
            <Text style={styles.completeButtonText}>Fiz</Text>
          </TouchableOpacity>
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
    position: 'relative',
  },
  greeting: {
    fontSize: 16,
    color: COLORS.gray,
  },
  subtitle: {
    fontSize: 32,
    fontWeight: 'bold',
    color: COLORS.ink,
  },
  date: {
    fontSize: 16,
    color: COLORS.gray,
    marginTop: 4,
  },
  addButton: {
    position: 'absolute',
    right: 0,
    top: 0,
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
