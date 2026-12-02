import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { sessionUserId, supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import { formatDateTime } from '../../lib/utils';
import { saoPauloWeekRange } from '../../lib/points';
import { useTopPadding } from '../../components/useTopPadding';
import Card from '../../components/Card';
import Avatar from '../../components/Avatar';
import type { Profile, TaskType } from '../../lib/types';

type Score = {
  id: string;
  points_awarded: number;
  completed_at: string;
  task: { title: string; type: TaskType } | { title: string; type: TaskType }[] | null;
};

function taskOf(score: Score) {
  if (!score.task) return null;
  return Array.isArray(score.task) ? score.task[0] : score.task;
}

export default function RankingScoresScreen() {
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [scores, setScores] = useState<Score[]>([]);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const topPadding = useTopPadding(12);

  const loadData = useCallback(async () => {
    if (!userId) return;
    const currentUserId = await sessionUserId();
    if (!currentUserId) {
      setLoading(false);
      return;
    }

    const { data: memberData } = await supabase
      .from('space_members')
      .select('space_id')
      .eq('user_id', currentUserId)
      .order('joined_at', { ascending: false })
      .limit(1)
      .single();

    if (!memberData) {
      setLoading(false);
      return;
    }

    const range = saoPauloWeekRange();
    const [profileResult, scoresResult] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', userId).single(),
      supabase
        .from('task_completions')
        .select('id, points_awarded, completed_at, task:tasks(title, type)')
        .eq('space_id', memberData.space_id)
        .eq('completed_by', userId)
        .gte('completed_at', range.start)
        .lt('completed_at', range.end)
        .order('completed_at', { ascending: false }),
    ]);

    setProfile(profileResult.data);
    setScores(scoresResult.data ?? []);
    setLoading(false);
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const family = scores.filter(score => taskOf(score)?.type !== 'pessoal');
  const personal = scores.filter(score => taskOf(score)?.type === 'pessoal');
  const familyTotal = family.reduce((sum, score) => sum + score.points_awarded, 0);
  const personalTotal = personal.reduce((sum, score) => sum + score.points_awarded, 0);
  const name = profile?.full_name?.trim().split(/\s+/)[0] || 'Alguém';

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, { paddingTop: topPadding }]}>
      <TouchableOpacity onPress={() => router.back()}>
        <Text style={styles.backText}>← Família</Text>
      </TouchableOpacity>

      <View style={styles.person}>
        <Avatar
          name={profile?.full_name ?? null}
          color={profile?.avatar_color}
          avatarPath={profile?.avatar_path}
          size={56}
        />
        <View>
          <Text style={styles.title}>{name}</Text>
          <Text style={styles.subtitle}>Pontuações desta semana</Text>
        </View>
      </View>

      {loading ? <Text style={styles.emptyText}>Carregando...</Text> : null}

      <ScoreGroup title="Família" total={familyTotal} scores={family} empty="Nenhuma pontuação da família nesta semana" />
      <ScoreGroup title="Pessoal" total={personalTotal} scores={personal} empty="Nenhuma pontuação pessoal nesta semana" />
    </ScrollView>
  );
}

function ScoreGroup({ title, total, scores, empty }: { title: string; total: number; scores: Score[]; empty: string }) {
  return (
    <View style={styles.group}>
      <View style={styles.groupHeader}>
        <Text style={styles.groupTitle}>{title}</Text>
        <Text style={styles.groupTotal}>{total} pts</Text>
      </View>
      {scores.length === 0 ? (
        <Card style={styles.emptyCard}>
          <Text style={styles.emptyText}>{empty}</Text>
        </Card>
      ) : (
        scores.map(score => {
          const task = taskOf(score);
          return (
            <Card key={score.id} style={styles.item}>
              <View style={styles.itemHeader}>
                <Text style={styles.itemTitle}>{task?.title || 'Tarefa'}</Text>
                <Text style={styles.points}>+{score.points_awarded}</Text>
              </View>
              <Text style={styles.meta}>{formatDateTime(score.completed_at)}</Text>
            </Card>
          );
        })
      )}
    </View>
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
    marginBottom: 16,
  },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: COLORS.ink,
  },
  subtitle: {
    fontSize: 16,
    color: COLORS.gray,
  },
  group: {
    marginBottom: 24,
  },
  groupHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 12,
  },
  groupTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: COLORS.ink,
  },
  groupTotal: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.gold,
  },
  item: {
    marginBottom: 12,
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  itemTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.ink,
  },
  points: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.gold,
  },
  meta: {
    marginTop: 4,
    fontSize: 13,
    color: COLORS.gray,
  },
  emptyCard: {
    padding: 20,
  },
  emptyText: {
    fontSize: 15,
    color: COLORS.gray,
  },
});
