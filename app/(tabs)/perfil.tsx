import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Switch, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import Card from '../../components/Card';
import Avatar from '../../components/Avatar';
import type { Profile, SpaceMember } from '../../lib/types';

export default function PerfilScreen() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [spaceMember, setSpaceMember] = useState<SpaceMember | null>(null);
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [nudgeWhenLate, setNudgeWhenLate] = useState(true);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  const loadData = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: profileData } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .single();

    if (profileData) {
      setProfile(profileData);
      setReminderEnabled(profileData.reminder_enabled);
      setNudgeWhenLate(profileData.nudge_when_late);
    }

    const { data: memberData } = await supabase
      .from('space_members')
      .select('*')
      .eq('user_id', user.id)
      .order('joined_at', { ascending: false })
      .limit(1)
      .single();

    if (memberData) {
      setSpaceMember(memberData);
    }

    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleUpdateSetting = async (field: string, value: boolean) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { error } = await supabase
      .from('profiles')
      .update({ [field]: value })
      .eq('id', user.id);

    if (error) {
      Alert.alert('Erro', 'Não foi possível atualizar a configuração');
    }
  };

  const handleLogout = async () => {
    Alert.alert(
      'Sair da conta',
      'Tem certeza que deseja sair?',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Sair',
          style: 'destructive',
          onPress: async () => {
            await supabase.auth.signOut();
            router.replace('/auth/login');
          },
        },
      ]
    );
  };

  if (loading) {
    return (
      <View style={styles.container}>
        <Text style={styles.loadingText}>Carregando...</Text>
      </View>
    );
  }

  const tasksCompletedThisWeek = 12;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Avatar
          name={profile?.full_name || null}
          color={profile?.avatar_color}
          size={80}
        />
        <Text style={styles.name}>{profile?.full_name || 'Você'}</Text>
        <Text style={styles.subtitle}>Membro da Nossa casa</Text>
      </View>

      <Card style={styles.statsCard}>
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statIcon}>🪙</Text>
            <View>
              <Text style={styles.statValue}>{spaceMember?.points || 0} pts</Text>
            </View>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statIcon}>🔥</Text>
            <View>
              <Text style={styles.statValue}>{spaceMember?.current_streak || 0} dias</Text>
              <Text style={styles.statLabel}>sequência</Text>
            </View>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statIcon}>✅</Text>
            <View>
              <Text style={styles.statValue}>{tasksCompletedThisWeek} feitos</Text>
              <Text style={styles.statLabel}>nesta semana</Text>
            </View>
          </View>
        </View>
      </Card>

      <Text style={styles.sectionTitle}>Conquistas</Text>
      <View style={styles.achievementsRow}>
        <Card style={styles.achievementCard}>
          <Text style={styles.achievementIcon}>✅</Text>
          <Text style={styles.achievementTitle}>5 dias</Text>
          <Text style={styles.achievementSubtitle}>seguidos</Text>
        </Card>
        <Card style={styles.achievementCard}>
          <Text style={styles.achievementIcon}>⭐</Text>
          <Text style={styles.achievementTitle}>Primeira</Text>
          <Text style={styles.achievementSubtitle}>foto</Text>
        </Card>
        <Card style={[styles.achievementCard, styles.lockedCard]}>
          <Text style={styles.achievementIcon}>🔒</Text>
          <Text style={styles.achievementTitle}>Semana</Text>
          <Text style={styles.achievementSubtitle}>perfeita</Text>
        </Card>
      </View>

      <Text style={styles.sectionTitle}>Notificações</Text>
      <Card style={styles.settingsCard}>
        <View style={styles.settingRow}>
          <Text style={styles.settingLabel}>Lembretes no horário</Text>
          <Switch
            value={reminderEnabled}
            onValueChange={(value) => {
              setReminderEnabled(value);
              handleUpdateSetting('reminder_enabled', value);
            }}
            trackColor={{ false: COLORS.lightGray, true: COLORS.success }}
            thumbColor={COLORS.white}
          />
        </View>
        <View style={styles.settingRow}>
          <Text style={styles.settingLabel}>Cutuco se atrasar</Text>
          <Switch
            value={nudgeWhenLate}
            onValueChange={(value) => {
              setNudgeWhenLate(value);
              handleUpdateSetting('nudge_when_late', value);
            }}
            trackColor={{ false: COLORS.lightGray, true: COLORS.success }}
            thumbColor={COLORS.white}
          />
        </View>
        <TouchableOpacity style={styles.settingRow}>
          <Text style={styles.settingLabel}>Tom dos lembretes</Text>
          <Text style={styles.settingValue}>
            {profile?.reminder_tone === 'leve' ? 'Leve' : 'Firme'} →
          </Text>
        </TouchableOpacity>
      </Card>

      <TouchableOpacity onPress={handleLogout}>
        <Text style={styles.logoutButton}>Sair da conta</Text>
      </TouchableOpacity>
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
  loadingText: {
    textAlign: 'center',
    marginTop: 48,
    fontSize: 16,
    color: COLORS.gray,
  },
  header: {
    alignItems: 'center',
    marginBottom: 24,
  },
  name: {
    fontSize: 24,
    fontWeight: 'bold',
    color: COLORS.ink,
    marginTop: 16,
  },
  subtitle: {
    fontSize: 16,
    color: COLORS.gray,
    marginTop: 4,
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
  sectionTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: COLORS.ink,
    marginBottom: 12,
  },
  achievementsRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 24,
  },
  achievementCard: {
    flex: 1,
    alignItems: 'center',
    padding: 16,
  },
  lockedCard: {
    opacity: 0.5,
  },
  achievementIcon: {
    fontSize: 32,
    marginBottom: 8,
  },
  achievementTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.ink,
    textAlign: 'center',
  },
  achievementSubtitle: {
    fontSize: 12,
    color: COLORS.gray,
    textAlign: 'center',
  },
  settingsCard: {
    marginBottom: 24,
  },
  settingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.lightGray,
  },
  settingLabel: {
    fontSize: 16,
    color: COLORS.ink,
  },
  settingValue: {
    fontSize: 16,
    color: COLORS.gray,
  },
  logoutButton: {
    fontSize: 16,
    color: COLORS.primary,
    fontWeight: '600',
    textAlign: 'center',
    padding: 16,
  },
});
