import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, RefreshControl, TextInput } from 'react-native';
import { sessionUserId, supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import { formatRelativeTime } from '../../lib/utils';
import Card from '../../components/Card';
import Button from '../../components/Button';
import type { Reward, Redemption, RewardLimitPeriod } from '../../lib/types';

export default function LojaScreen() {
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [redemptions, setRedemptions] = useState<Redemption[]>([]);
  const [userPoints, setUserPoints] = useState(0);
  const [spaceId, setSpaceId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [cost, setCost] = useState('');
  const [maxRedemptions, setMaxRedemptions] = useState('');
  const [limitPeriod, setLimitPeriod] = useState<RewardLimitPeriod>('nenhum');
  const [periodLimit, setPeriodLimit] = useState('1');
  const [saving, setSaving] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [usage, setUsage] = useState<{ reward_id: string; redeemed_by: string; redeemed_at: string }[]>([]);

  const loadData = async () => {
    const currentUserId = await sessionUserId();
    if (!currentUserId) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    setUserId(currentUserId);

    const { data: memberData } = await supabase
      .from('space_members')
      .select('points, space_id')
      .eq('user_id', currentUserId)
      .order('joined_at', { ascending: false })
      .limit(1)
      .single();

    if (memberData) {
      setUserPoints(memberData.points);
      setSpaceId(memberData.space_id);

      const [rewardsResult, redemptionsResult, usageResult] = await Promise.all([
        supabase
          .from('rewards')
          .select('*')
          .eq('space_id', memberData.space_id)
          .eq('is_active', true)
          .order('cost', { ascending: true }),
        supabase
          .from('redemptions')
          .select('*, profile:profiles(*), reward:rewards(*)')
          .eq('space_id', memberData.space_id)
          .order('redeemed_at', { ascending: false })
          .limit(10),
        supabase
          .from('redemptions')
          .select('reward_id, redeemed_by, redeemed_at')
          .eq('space_id', memberData.space_id),
      ]);

      if (rewardsResult.data) setRewards(rewardsResult.data);
      if (redemptionsResult.data) setRedemptions(redemptionsResult.data);
      setUsage(usageResult.data ?? []);
    }

    setLoading(false);
    setRefreshing(false);
  };

  useEffect(() => {
    loadData();
  }, []);

  const periodStart = (period: RewardLimitPeriod) => {
    const now = new Date();
    if (period === 'mes') return new Date(now.getFullYear(), now.getMonth(), 1);
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - start.getDay());
    return start;
  };

  const rewardUsage = (reward: Reward) => {
    const rows = usage.filter(item => item.reward_id === reward.id);
    const mine = userId ? rows.filter(item => item.redeemed_by === userId) : [];
    const inPeriod = reward.limit_period === 'nenhum'
      ? 0
      : mine.filter(item => new Date(item.redeemed_at) >= periodStart(reward.limit_period)).length;
    const periodCap = reward.period_limit ?? 1;
    const totalLeft = reward.max_redemptions == null ? null : Math.max(reward.max_redemptions - rows.length, 0);
    const blockedByStock = totalLeft === 0;
    const blockedByPeriod = reward.limit_period !== 'nenhum' && inPeriod >= periodCap;
    return { totalLeft, blockedByStock, blockedByPeriod };
  };

  const limitLabel = (reward: Reward) => {
    const parts: string[] = [];
    const { totalLeft } = rewardUsage(reward);
    if (reward.max_redemptions != null) {
      parts.push(totalLeft === 0 ? 'Esgotada' : `Restam ${totalLeft} de ${reward.max_redemptions}`);
    }
    if (reward.limit_period === 'semana') {
      parts.push(`${reward.period_limit ?? 1} por pessoa por semana`);
    }
    if (reward.limit_period === 'mes') {
      parts.push(`${reward.period_limit ?? 1} por pessoa por mês`);
    }
    return parts.join(' · ');
  };

  const handleCreate = async () => {
    const points = Number(cost.replace(',', '.'));
    if (!title.trim() || !Number.isFinite(points) || points < 1) {
      Alert.alert('Falta alguma coisa', 'Coloque o nome e um custo de pelo menos 1 ponto.');
      return;
    }
    const totalLimit = maxRedemptions.trim() ? Number(maxRedemptions) : null;
    const perPeriod = Number(periodLimit);
    if (totalLimit !== null && (!Number.isInteger(totalLimit) || totalLimit < 1)) {
      Alert.alert('Limite inválido', 'A quantidade total precisa ser um número maior que zero, ou fique em branco para não limitar.');
      return;
    }
    if (limitPeriod !== 'nenhum' && (!Number.isInteger(perPeriod) || perPeriod < 1)) {
      Alert.alert('Limite inválido', 'Informe quantas vezes cada pessoa pode resgatar nesse período.');
      return;
    }
    if (!spaceId || !userId) return;

    setSaving(true);
    const { error } = await supabase.from('rewards').insert({
      space_id: spaceId,
      title: title.trim(),
      description: description.trim() || null,
      cost: Math.round(points),
      max_redemptions: totalLimit,
      limit_period: limitPeriod,
      period_limit: limitPeriod === 'nenhum' ? null : perPeriod,
      created_by: userId,
    });
    setSaving(false);

    if (error) {
      Alert.alert('Erro', error.message || 'Não foi possível cadastrar a recompensa');
      return;
    }

    setTitle('');
    setDescription('');
    setCost('');
    setMaxRedemptions('');
    setLimitPeriod('nenhum');
    setPeriodLimit('1');
    setShowForm(false);
    loadData();
  };

  const handleRedeem = async (reward: Reward) => {
    const { blockedByStock, blockedByPeriod } = rewardUsage(reward);
    if (blockedByStock) {
      Alert.alert('Esgotada', 'Essa recompensa já atingiu o limite de resgates.');
      return;
    }
    if (blockedByPeriod) {
      Alert.alert(
        'Limite do período',
        reward.limit_period === 'mes'
          ? 'Você já resgatou o máximo neste mês.'
          : 'Você já resgatou o máximo nesta semana.'
      );
      return;
    }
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

      {showForm ? (
        <Card style={styles.formCard}>
          <Text style={styles.sectionTitle}>Nova recompensa</Text>
          <TextInput
            style={styles.input}
            placeholder="Nome (ex: Escolher o filme)"
            placeholderTextColor={COLORS.gray}
            value={title}
            onChangeText={setTitle}
          />
          <TextInput
            style={styles.input}
            placeholder="Descrição (opcional)"
            placeholderTextColor={COLORS.gray}
            value={description}
            onChangeText={setDescription}
          />
          <TextInput
            style={styles.input}
            placeholder="Custo em pontos"
            placeholderTextColor={COLORS.gray}
            value={cost}
            onChangeText={setCost}
            keyboardType="number-pad"
          />
          <TextInput
            style={styles.input}
            placeholder="Quantidade total (vazio = sem limite)"
            placeholderTextColor={COLORS.gray}
            value={maxRedemptions}
            onChangeText={setMaxRedemptions}
            keyboardType="number-pad"
          />
          <Text style={styles.fieldLabel}>Limite por pessoa</Text>
          <View style={styles.choiceRow}>
            {([
              ['nenhum', 'Sem limite'],
              ['semana', 'Por semana'],
              ['mes', 'Por mês'],
            ] as const).map(([value, label]) => (
              <TouchableOpacity
                key={value}
                style={[styles.choice, limitPeriod === value && styles.choiceActive]}
                onPress={() => setLimitPeriod(value)}
              >
                <Text style={[styles.choiceText, limitPeriod === value && styles.choiceTextActive]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {limitPeriod !== 'nenhum' && (
            <TextInput
              style={styles.input}
              placeholder={limitPeriod === 'semana' ? 'Vezes por semana' : 'Vezes por mês'}
              placeholderTextColor={COLORS.gray}
              value={periodLimit}
              onChangeText={setPeriodLimit}
              keyboardType="number-pad"
            />
          )}
          <Button title="Cadastrar" onPress={handleCreate} loading={saving} />
          <TouchableOpacity onPress={() => setShowForm(false)} style={styles.cancelButton}>
            <Text style={styles.cancelText}>Cancelar</Text>
          </TouchableOpacity>
        </Card>
      ) : (
        <Button
          title="Nova recompensa"
          onPress={() => setShowForm(true)}
          variant="outline"
          style={styles.createButton}
        />
      )}

      <Text style={styles.sectionTitle}>Disponíveis</Text>
      {rewards.length === 0 ? (
        <Card style={styles.emptyCard}>
          <Text style={styles.emptyText}>Nenhuma recompensa disponível ainda</Text>
        </Card>
      ) : (
        rewards.map(reward => {
          const { blockedByStock, blockedByPeriod } = rewardUsage(reward);
          const canRedeem = userPoints >= reward.cost && !blockedByStock && !blockedByPeriod;
          const note = limitLabel(reward);
          return (
          <Card key={reward.id} style={styles.rewardCard}>
            <View style={styles.rewardInfo}>
              <Text style={styles.rewardTitle}>{reward.title}</Text>
              {reward.description && (
                <Text style={styles.rewardDescription}>{reward.description}</Text>
              )}
              <Text style={styles.rewardCost}>{reward.cost} pts</Text>
              {note ? <Text style={styles.rewardLimit}>{note}</Text> : null}
            </View>
            <Button
              title={blockedByStock ? 'Esgotada' : blockedByPeriod ? 'Limite atingido' : 'Resgatar'}
              onPress={() => handleRedeem(reward)}
              variant={canRedeem ? 'primary' : 'outline'}
              disabled={!canRedeem}
              style={styles.redeemButton}
            />
          </Card>
          );
        })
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
  createButton: {
    marginBottom: 24,
  },
  formCard: {
    marginBottom: 24,
  },
  input: {
    backgroundColor: COLORS.background,
    borderRadius: 12,
    padding: 14,
    fontSize: 16,
    color: COLORS.ink,
    marginBottom: 12,
  },
  cancelButton: {
    alignItems: 'center',
    paddingTop: 12,
  },
  cancelText: {
    color: COLORS.gray,
    fontSize: 16,
    fontWeight: '600',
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
  rewardLimit: {
    fontSize: 14,
    color: COLORS.gray,
    marginTop: 4,
  },
  fieldLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.ink,
    marginBottom: 8,
  },
  choiceRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  choice: {
    flex: 1,
    backgroundColor: COLORS.background,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  choiceActive: {
    backgroundColor: COLORS.primary,
  },
  choiceText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.ink,
    textAlign: 'center',
  },
  choiceTextActive: {
    color: COLORS.white,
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
