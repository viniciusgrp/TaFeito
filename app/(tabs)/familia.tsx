import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Share, RefreshControl } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { sessionUserId, supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import { formatRelativeTime } from '../../lib/utils';
import { saoPauloWeekRange } from '../../lib/points';
import Card from '../../components/Card';
import Avatar from '../../components/Avatar';
import type { SpaceMember, Activity, Space } from '../../lib/types';

export default function FamiliaScreen() {
  const [space, setSpace] = useState<Space | null>(null);
  const [members, setMembers] = useState<SpaceMember[]>([]);
  const [weeklyRanking, setWeeklyRanking] = useState<SpaceMember[]>([]);
  const [recentActivity, setRecentActivity] = useState<Activity[]>([]);
  const [weekPoints, setWeekPoints] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const router = useRouter();

  const loadData = useCallback(async () => {
    const userId = await sessionUserId();
    if (!userId) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const { data: memberData } = await supabase
      .from('space_members')
      .select('space_id')
      .eq('user_id', userId)
      .order('joined_at', { ascending: false })
      .limit(1)
      .single();

    if (memberData) {
      const range = saoPauloWeekRange();
      const [spaceResult, membersResult, activityResult, scoresResult] = await Promise.all([
        supabase.from('spaces').select('*').eq('id', memberData.space_id).single(),
        supabase
          .from('space_members')
          .select('*, profile:profiles(*)')
          .eq('space_id', memberData.space_id)
          .order('points', { ascending: false }),
        supabase
          .from('activity')
          .select('*, profile:profiles!activity_user_id_fkey(*), task:tasks(id, title)')
          .eq('space_id', memberData.space_id)
          .order('created_at', { ascending: false })
          .limit(10),
        supabase
          .from('task_completions')
          .select('completed_by, points_awarded, task:tasks(type)')
          .eq('space_id', memberData.space_id)
          .gte('completed_at', range.start)
          .lt('completed_at', range.end),
      ]);

      const totals: Record<string, number> = {};
      for (const row of scoresResult.data ?? []) {
        const task = Array.isArray(row.task) ? row.task[0] : row.task;
        if (task?.type === 'pessoal') continue;
        totals[row.completed_by] = (totals[row.completed_by] ?? 0) + row.points_awarded;
      }
      setWeekPoints(totals);

      if (spaceResult.data) setSpace(spaceResult.data);
      if (membersResult.data) {
        setMembers(membersResult.data);
        setWeeklyRanking([...membersResult.data].sort((a, b) => (totals[b.user_id] ?? 0) - (totals[a.user_id] ?? 0)));
      }
      if (activityResult.data) setRecentActivity(activityResult.data);
    }

    setLoading(false);
    setRefreshing(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const handleShare = async () => {
    if (!space) return;
    
    try {
      await Share.share({
        message: `Entre no espaço "${space.name}" no Tá Feito! Código: ${space.invite_code}`,
      });
    } catch (error) {
      console.error('Error sharing:', error);
    }
  };

  const onRefresh = () => {
    setRefreshing(true);
    loadData();
  };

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
        <View>
          <Text style={styles.title}>Família</Text>
          <Text style={styles.spaceName}>{space?.name}</Text>
        </View>
        <TouchableOpacity style={styles.inviteButton} onPress={handleShare}>
          <Text style={styles.inviteButtonText}>Convidar</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.membersRow}>
        {members.map(member => (
          <Avatar
            key={member.user_id}
            name={member.profile?.full_name || null}
            color={member.profile?.avatar_color}
            avatarPath={member.profile?.avatar_path}
            size={56}
          />
        ))}
      </View>

      <Card style={styles.rankingCard}>
        <Text style={styles.cardTitle}>Ranking da semana</Text>
        <Text style={styles.cardSubtitle}>Reinicia no domingo</Text>

        <View style={styles.rankingList}>
          {weeklyRanking.map((member, index) => {
            const points = weekPoints[member.user_id] ?? 0;
            const top = weekPoints[weeklyRanking[0]?.user_id] || 1;
            return (
            <View key={member.user_id} style={styles.rankingItem}>
              <View style={styles.rankingLeft}>
                <Text style={styles.rankingPosition}>{index + 1}</Text>
                <Avatar
                  name={member.profile?.full_name || null}
                  color={member.profile?.avatar_color}
                  avatarPath={member.profile?.avatar_path}
                  size={40}
                />
                <TouchableOpacity onPress={() => router.push(`/ranking/${member.user_id}`)}>
                  <Text style={styles.rankingName}>
                    {member.profile?.full_name?.split(' ')[0] || 'Você'}
                  </Text>
                </TouchableOpacity>
              </View>
              
              <View style={styles.rankingRight}>
                <View style={styles.progressBar}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${Math.min((points / top) * 100, 100)}%` }
                    ]}
                  />
                </View>
                <Text style={styles.rankingPoints}>{points} pts</Text>
              </View>
            </View>
            );
          })}
        </View>
      </Card>

      <Card style={styles.activityCard}>
        <Text style={styles.cardTitle}>Atividade recente</Text>

        <View style={styles.activityList}>
          {recentActivity.map(activity => (
            <View key={activity.id} style={styles.activityItem}>
              <Text style={styles.activityText}>
                {(activity.profile?.full_name?.trim().split(/\s+/)[0]) || 'Alguém'}{' '}
                {activity.activity_type === 'task_completed' && activity.task
                  ? `fez ${activity.task.title.toLowerCase()}`
                  : 'completou uma tarefa'}
              </Text>
              <View style={styles.activityMeta}>
                {activity.activity_type === 'task_completed' && (
                  <Text style={styles.activityPoints}>+10</Text>
                )}
                <Text style={styles.activityTime}>
                  {formatRelativeTime(activity.created_at)}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </Card>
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
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  title: {
    fontSize: 32,
    fontWeight: 'bold',
    color: COLORS.ink,
  },
  spaceName: {
    fontSize: 16,
    color: COLORS.gray,
    marginTop: 4,
  },
  inviteButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  inviteButtonText: {
    color: COLORS.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  membersRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 24,
  },
  rankingCard: {
    marginBottom: 24,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: COLORS.ink,
    marginBottom: 4,
  },
  cardSubtitle: {
    fontSize: 14,
    color: COLORS.gray,
    marginBottom: 16,
  },
  rankingList: {
    gap: 16,
  },
  rankingItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rankingLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  rankingPosition: {
    fontSize: 18,
    fontWeight: 'bold',
    color: COLORS.ink,
    width: 24,
  },
  rankingName: {
    fontSize: 16,
    color: COLORS.primary,
    fontWeight: '600',
  },
  rankingRight: {
    alignItems: 'flex-end',
    gap: 4,
    flex: 1,
  },
  progressBar: {
    width: '100%',
    height: 8,
    backgroundColor: COLORS.lightGray,
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: COLORS.gold,
    borderRadius: 4,
  },
  rankingPoints: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.ink,
  },
  activityCard: {
    marginBottom: 24,
  },
  activityList: {
    gap: 12,
  },
  activityItem: {
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.lightGray,
  },
  activityText: {
    fontSize: 14,
    color: COLORS.ink,
    marginBottom: 4,
  },
  activityMeta: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  activityPoints: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.gold,
  },
  activityTime: {
    fontSize: 12,
    color: COLORS.gray,
  },
});
