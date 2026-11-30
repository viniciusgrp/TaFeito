import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, RefreshControl } from 'react-native';
import { supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import { formatRelativeTime } from '../../lib/utils';
import Card from '../../components/Card';
import Button from '../../components/Button';
import type { Reward, Redemption, SpaceMember } from '../../lib/types';

export default function LojaScreen() {
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [redemptions, setRedemptions] = useState<Redemption[]>([]);
  const [userPoints, setUserPoints] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: memberData } = await supabase
      .from('space_members')
      .select('*')
      .eq('user_id', user.id)
      .order('joined_at', { ascending: false })
      .limit(1)
      .single();

    if (memberData) {
      setUserPoints(memberData.points);

      const { data: rewardsData } = await supabase
        .from('rewards')
        .select('*')
        .eq('space_id', memberData.space_id)
        .eq('is_active', true)
        .order('cost', { ascending: true });

      if (rewardsData) {
        setRewards(rewardsData);
      }

      const { data: redemptionsData } = await supabase
        .from('redemptions')
        .select('*, profile:profiles(*), reward:rewards(*)')
        .eq('space_id', memberData.space_id)
        .order('redeemed_at', { ascending: false })
        .limit(10);

      if (redemptionsData) {
        setRedemptions(redemptionsData);
      }
    }

    setLoading(false);
    setRefreshing(false);
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleRedeem = async (reward: Reward) => {
    if (userPoints < reward.cost) {
      Alert.alert('Pontos insuficientes', 'Você não tem pontos suficientes para resgatar esta recompensa.');
      return;
    }

    Alert.alert(
      'Resgatar recompensa',
      `Deseja resgatar "${reward.title}" por ${reward.cost} pts?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Resgatar',
          onPress: async () => {
            const { data: redemptionId, error } = await supabase
              .rpc('redeem_reward', {
                p_reward_id: reward.id
              });

            if (error) {
              Alert.alert('Erro', error.message || 'Não foi possível resgatar a recompensa');
            } else if (redemptionId) {
              Alert.alert('Sucesso', 'Recompensa resgatada!');
              loadData();
            }
          },
        },
      ]
    );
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
      <Text style={styles.title}>Recompensas</Text>
      <Text style={styles.subtitle}>Loja da família</Text>

      <Card style={styles.pointsCard}>
        <Text style={styles.pointsIcon}>🪙</Text>
        <View style={styles.pointsInfo}>
          <Text style={styles.pointsValue}>{userPoints} pts</Text>
          <Text style={styles.pointsLabel}>seus pontos</Text>
        </View>
      </Card>

      <Text style={styles.sectionTitle}>Disponíveis</Text>
      {rewards.length === 0 ? (
        <Card style={styles.emptyCard}>
          <Text style={styles.emptyText}>Nenhuma recompensa disponível ainda</Text>
        </Card>
      ) : (
        rewards.map(reward => (
          <Card key={reward.id} style={styles.rewardCard}>
            <View style={styles.rewardInfo}>
              <Text style={styles.rewardTitle}>{reward.title}</Text>
              {reward.description && (
                <Text style={styles.rewardDescription}>{reward.description}</Text>
              )}
              <Text style={styles.rewardCost}>{reward.cost} pts</Text>
            </View>
            <Button
              title="Resgatar"
              onPress={() => handleRedeem(reward)}
              variant={userPoints >= reward.cost ? 'primary' : 'outline'}
              disabled={userPoints < reward.cost}
              style={styles.redeemButton}
            />
          </Card>
        ))
      )}

      <Text style={styles.sectionTitle}>Resgatadas</Text>
      {redemptions.length === 0 ? (
        <Card style={styles.emptyCard}>
          <Text style={styles.emptyText}>Nenhuma recompensa resgatada ainda</Text>
        </Card>
      ) : (
        redemptions.map(redemption => (
          <Card key={redemption.id} style={styles.redemptionCard}>
            <View style={styles.redemptionBadge}>
              <Text style={styles.redemptionBadgeText}>Resgatada</Text>
            </View>
            <Text style={styles.redemptionTitle}>{redemption.reward?.title}</Text>
            <Text style={styles.redemptionMeta}>
              por {redemption.profile?.full_name?.split(' ')[0]} · {formatRelativeTime(redemption.redeemed_at)}
            </Text>
          </Card>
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
    paddingBottom: 32,
  },
  loadingText: {
    textAlign: 'center',
    marginTop: 48,
    fontSize: 16,
    color: COLORS.gray,
  },
  title: {
    fontSize: 32,
    fontWeight: 'bold',
    color: COLORS.ink,
  },
  subtitle: {
    fontSize: 16,
    color: COLORS.gray,
    marginBottom: 24,
  },
  pointsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginBottom: 24,
  },
  pointsIcon: {
    fontSize: 48,
  },
  pointsInfo: {
    flex: 1,
  },
  pointsValue: {
    fontSize: 24,
    fontWeight: 'bold',
    color: COLORS.ink,
  },
  pointsLabel: {
    fontSize: 14,
    color: COLORS.gray,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: COLORS.ink,
    marginBottom: 12,
  },
  rewardCard: {
    marginBottom: 12,
  },
  rewardInfo: {
    marginBottom: 12,
  },
  rewardTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: COLORS.ink,
    marginBottom: 4,
  },
  rewardDescription: {
    fontSize: 14,
    color: COLORS.gray,
    marginBottom: 8,
  },
  rewardCost: {
    fontSize: 16,
    fontWeight: 'bold',
    color: COLORS.gold,
  },
  redeemButton: {
    paddingVertical: 12,
  },
  emptyCard: {
    padding: 24,
    alignItems: 'center',
    marginBottom: 24,
  },
  emptyText: {
    fontSize: 16,
    color: COLORS.gray,
  },
  redemptionCard: {
    marginBottom: 12,
  },
  redemptionBadge: {
    alignSelf: 'flex-start',
    backgroundColor: COLORS.success,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 8,
    marginBottom: 8,
  },
  redemptionBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.white,
  },
  redemptionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.ink,
    marginBottom: 4,
  },
  redemptionMeta: {
    fontSize: 14,
    color: COLORS.gray,
  },
});
