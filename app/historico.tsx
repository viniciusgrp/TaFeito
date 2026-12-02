import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { sessionUserId, supabase } from '../lib/supabase';
import { COLORS } from '../lib/constants';
import { formatTime, saoPauloDayLabel, saoPauloDayRange } from '../lib/utils';
import { useTopPadding } from '../components/useTopPadding';
import Card from '../components/Card';
import Avatar from '../components/Avatar';
import type { TaskCompletion } from '../lib/types';

export default function HistoricoScreen() {
  const [completions, setCompletions] = useState<TaskCompletion[]>([]);
  const [dayOffset, setDayOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const topPadding = useTopPadding(12);

  const loadData = useCallback(async (offset: number) => {
    const userId = await sessionUserId();
    if (!userId) {
      setLoading(false);
      return;
    }

    const { data: memberData } = await supabase
      .from('space_members')
      .select('space_id')
      .eq('user_id', userId)
      .order('joined_at', { ascending: false })
      .limit(1)
      .single();

    if (!memberData) {
      setCompletions([]);
      setLoading(false);
      return;
    }

    const { start, end } = saoPauloDayRange(offset);
    const { data } = await supabase
      .from('task_completions')
      .select('*, profile:profiles(*), task:tasks(id, title, type)')
      .eq('space_id', memberData.space_id)
      .gte('completed_at', start)
      .lt('completed_at', end)
      .order('completed_at', { ascending: false });

    setCompletions(data ?? []);
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadData(dayOffset);
    }, [dayOffset, loadData])
  );

  const changeDay = (nextOffset: number) => {
    if (nextOffset > 0) return;
    setLoading(true);
    setDayOffset(nextOffset);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, { paddingTop: topPadding }]}>
      <TouchableOpacity onPress={() => router.back()}>
        <Text style={styles.backText}>← Voltar</Text>
      </TouchableOpacity>
      <Text style={styles.title}>Histórico</Text>
      <Text style={styles.subtitle}>Tarefas feitas pela família</Text>

      <View style={styles.dayRow}>
        <TouchableOpacity style={styles.dayButton} onPress={() => changeDay(dayOffset - 1)}>
          <Text style={styles.dayButtonText}>‹</Text>
        </TouchableOpacity>
        <View style={styles.dayLabelWrap}>
          <Text style={styles.dayLabel}>{saoPauloDayLabel(dayOffset)}</Text>
          {dayOffset < 0 ? (
            <TouchableOpacity onPress={() => changeDay(0)}>
              <Text style={styles.todayLink}>Voltar para hoje</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        <TouchableOpacity
          style={[styles.dayButton, dayOffset === 0 && styles.dayButtonDisabled]}
          onPress={() => changeDay(dayOffset + 1)}
          disabled={dayOffset === 0}
        >
          <Text style={[styles.dayButtonText, dayOffset === 0 && styles.dayButtonTextDisabled]}>›</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <Text style={styles.emptyText}>Carregando...</Text>
      ) : completions.length === 0 ? (
        <Card style={styles.emptyCard}>
          <Text style={styles.emptyText}>Nenhuma tarefa feita neste dia</Text>
        </Card>
      ) : (
        completions.map(completion => (
          <TouchableOpacity
            key={completion.id}
            onPress={() => router.push(`/task/${completion.task_id}`)}
          >
            <Card style={styles.item}>
              <View style={styles.itemHeader}>
                <Text style={styles.itemTitle}>{completion.task?.title || 'Tarefa'}</Text>
                <Text style={styles.points}>+{completion.points_awarded}</Text>
              </View>
              <View style={styles.itemFooter}>
                <View style={styles.person}>
                  <Avatar
                    name={completion.profile?.full_name ?? null}
                    color={completion.profile?.avatar_color}
                    avatarPath={completion.profile?.avatar_path}
                    size={28}
                  />
                  <Text style={styles.personName}>
                    {completion.profile?.full_name?.trim().split(/\s+/)[0] || 'Alguém'}
                  </Text>
                </View>
                <Text style={styles.meta}>
                  {formatTime(completion.completed_at)}
                  {completion.was_on_time ? ' · no prazo' : ''}
                  {completion.task?.type === 'casa' ? ' · casa' : completion.task?.type === 'pessoal' ? ' · pessoal' : ''}
                </Text>
              </View>
            </Card>
          </TouchableOpacity>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  content: {
    padding: 16,
    paddingBottom: 48,
  },
  backText: {
    fontSize: 16,
    color: COLORS.primary,
    fontWeight: '600',
    marginBottom: 12,
  },
  title: {
    fontSize: 32,
    fontWeight: 'bold',
    color: COLORS.ink,
  },
  subtitle: {
    fontSize: 16,
    color: COLORS.gray,
    marginTop: 4,
    marginBottom: 20,
  },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 20,
    gap: 12,
  },
  dayButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayButtonDisabled: {
    opacity: 0.4,
  },
  dayButtonText: {
    fontSize: 28,
    color: COLORS.ink,
    lineHeight: 32,
  },
  dayButtonTextDisabled: {
    color: COLORS.gray,
  },
  dayLabelWrap: {
    flex: 1,
    alignItems: 'center',
  },
  dayLabel: {
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.ink,
    textAlign: 'center',
  },
  todayLink: {
    marginTop: 4,
    fontSize: 13,
    color: COLORS.primary,
    fontWeight: '600',
  },
  emptyCard: {
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 16,
    color: COLORS.gray,
    textAlign: 'center',
  },
  item: {
    marginBottom: 12,
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  itemTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.ink,
  },
  points: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.success,
  },
  itemFooter: {
    marginTop: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  personName: {
    fontSize: 14,
    color: COLORS.ink,
  },
  meta: {
    flexShrink: 1,
    fontSize: 13,
    color: COLORS.gray,
    textAlign: 'right',
  },
});
