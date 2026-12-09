import React, { useCallback, useRef, useState } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView, TouchableOpacity, Switch, Alert, Modal } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { sessionUserId, supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import { base64ToBytes } from '../../lib/photo';
import { startOfWeekSaoPauloIso } from '../../lib/points';
import { evaluateAchievements } from '../../lib/achievements';
import { clearNotificationsOnLogout, syncNotifications } from '../../lib/notifications';
import Card from '../../components/Card';
import Avatar from '../../components/Avatar';
import type { Profile, Space, SpaceMember, ReminderTone } from '../../lib/types';

export default function PerfilScreen() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [spaceMember, setSpaceMember] = useState<SpaceMember | null>(null);
  const [space, setSpace] = useState<Space | null>(null);
  const [userId, setUserId] = useState('');
  const [tasksCompletedThisWeek, setTasksCompletedThisWeek] = useState(0);
  const [completionStats, setCompletionStats] = useState({ total: 0, onTime: 0, photos: 0 });
  const [showAchievements, setShowAchievements] = useState(false);
  const [pointsBaixa, setPointsBaixa] = useState('10');
  const [pointsMedia, setPointsMedia] = useState('15');
  const [pointsAlta, setPointsAlta] = useState('20');
  const [savingPoints, setSavingPoints] = useState(false);
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [nudgeWhenLate, setNudgeWhenLate] = useState(true);
  const [loading, setLoading] = useState(true);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const nameFocused = useRef(false);
  const router = useRouter();

  const loadData = async () => {
    const currentUserId = await sessionUserId();
    if (!currentUserId) {
      setLoading(false);
      return;
    }
    setUserId(currentUserId);

    const [profileResult, memberResult] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', currentUserId).single(),
      supabase
        .from('space_members')
        .select('*')
        .eq('user_id', currentUserId)
        .order('joined_at', { ascending: false })
        .limit(1)
        .single(),
    ]);

    if (profileResult.data) {
      setProfile(profileResult.data);
      setReminderEnabled(profileResult.data.reminder_enabled);
      setNudgeWhenLate(profileResult.data.nudge_when_late);
      if (!nameFocused.current) {
        setNameDraft(profileResult.data.full_name ?? '');
      }
    }

    if (memberResult.data) {
      setSpaceMember(memberResult.data);

      const [spaceResult, completionsResult] = await Promise.all([
        supabase.from('spaces').select('*').eq('id', memberResult.data.space_id).single(),
        supabase
          .from('task_completions')
          .select('was_on_time, photo_path, completed_at')
          .eq('space_id', memberResult.data.space_id)
          .eq('completed_by', currentUserId),
      ]);

      if (spaceResult.data) {
        setSpace(spaceResult.data);
        setPointsBaixa(String(spaceResult.data.points_baixa));
        setPointsMedia(String(spaceResult.data.points_media));
        setPointsAlta(String(spaceResult.data.points_alta));
      }

      const rows = completionsResult.data ?? [];
      const weekStart = new Date(startOfWeekSaoPauloIso()).getTime();
      setTasksCompletedThisWeek(rows.filter(row => new Date(row.completed_at).getTime() >= weekStart).length);
      setCompletionStats({
        total: rows.length,
        onTime: rows.filter(row => row.was_on_time).length,
        photos: rows.filter(row => row.photo_path).length,
      });
    }

    setLoading(false);
  };

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [])
  );

  const saveName = async () => {
    const next = nameDraft.trim();
    if (!userId || next === (profile?.full_name ?? '')) return;
    if (!next) {
      Alert.alert('Nome', 'Escreva seu nome para a família ver quem fez a tarefa');
      setNameDraft(profile?.full_name ?? '');
      return;
    }

    const { error } = await supabase
      .from('profiles')
      .update({ full_name: next })
      .eq('id', userId);

    if (error) {
      Alert.alert('Erro', 'Não foi possível salvar o nome');
      return;
    }

    setProfile(current => current ? { ...current, full_name: next } : current);
    setNameDraft(next);
  };

  const handleUpdateSetting = async (field: string, value: boolean) => {
    if (!userId) return;

    const { error } = await supabase
      .from('profiles')
      .update({ [field]: value })
      .eq('id', userId);

    if (error) {
      Alert.alert('Erro', 'Não foi possível atualizar a configuração');
      return;
    }
    syncNotifications();
  };

  const handleUpdateTone = async (tone: ReminderTone) => {
    if (!userId || tone === profile?.reminder_tone) return;
    const previous = profile?.reminder_tone;
    setProfile(current => current ? { ...current, reminder_tone: tone } : current);

    const { error } = await supabase
      .from('profiles')
      .update({ reminder_tone: tone })
      .eq('id', userId);

    if (error) {
      setProfile(current => current && previous ? { ...current, reminder_tone: previous } : current);
      Alert.alert('Erro', 'Não foi possível atualizar o tom');
      return;
    }
    syncNotifications();
  };

  const handlePickPhoto = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permissão negada', 'Precisamos de acesso às suas fotos');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.7,
      base64: true,
    });

    const asset = result.canceled ? null : result.assets[0];
    if (!asset?.base64 || !userId) return;

    setUploadingPhoto(true);
    try {
      const path = `${userId}/${Date.now()}.jpg`;
      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(path, base64ToBytes(asset.base64), { contentType: 'image/jpeg' });

      if (uploadError) {
        Alert.alert('Erro', uploadError.message || 'Não foi possível enviar a foto');
        return;
      }

      if (profile?.avatar_path) {
        await supabase.storage.from('avatars').remove([profile.avatar_path]);
      }

      const { error: updateError } = await supabase
        .from('profiles')
        .update({ avatar_path: path })
        .eq('id', userId);

      if (updateError) {
        Alert.alert('Erro', 'A foto foi enviada, mas não ficou salva no perfil');
        return;
      }

      setProfile(current => current ? { ...current, avatar_path: path } : current);
    } catch {
      Alert.alert('Erro', 'Não foi possível enviar a foto');
    } finally {
      setUploadingPhoto(false);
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
            await clearNotificationsOnLogout();
            await supabase.auth.signOut();
            router.replace('/auth/login');
          },
        },
      ]
    );
  };

  const handleSavePoints = async () => {
    if (!space || space.owner_id !== userId) return;

    const baixa = Number(pointsBaixa);
    const media = Number(pointsMedia);
    const alta = Number(pointsAlta);
    if (![baixa, media, alta].every(value => Number.isInteger(value) && value > 0)) {
      Alert.alert('Pontos inválidos', 'Cada nível precisa valer um número inteiro maior que zero');
      return;
    }

    setSavingPoints(true);
    const { error } = await supabase
      .from('spaces')
      .update({
        points_baixa: baixa,
        points_media: media,
        points_alta: alta,
      })
      .eq('id', space.id);

    setSavingPoints(false);
    if (error) {
      Alert.alert('Erro', 'Não foi possível salvar os pontos');
      return;
    }

    setSpace({ ...space, points_baixa: baixa, points_media: media, points_alta: alta });
    Alert.alert('Salvo', 'Os próximos feitos usam esses valores');
  };

  if (loading) {
    return (
      <View style={styles.container}>
        <Text style={styles.loadingText}>Carregando...</Text>
      </View>
    );
  }

  const isOwner = space?.owner_id === userId;
  const { evaluated, last, next } = evaluateAchievements({
    streak: spaceMember?.longest_streak || 0,
    points: (spaceMember?.points || 0) + (spaceMember?.personal_points || 0),
    completions: completionStats.total,
    onTime: completionStats.onTime,
    photos: completionStats.photos,
    week: tasksCompletedThisWeek,
    avatar: profile?.avatar_path ? 1 : 0,
  });

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handlePickPhoto} disabled={uploadingPhoto} style={styles.avatarButton}>
          <Avatar
            name={profile?.full_name || null}
            color={profile?.avatar_color}
            avatarPath={profile?.avatar_path}
            size={88}
          />
          <View style={styles.cameraBadge}>
            <Text style={styles.cameraBadgeText}>{uploadingPhoto ? '...' : '📷'}</Text>
          </View>
        </TouchableOpacity>
        <TextInput
          style={styles.name}
          value={nameDraft}
          onChangeText={setNameDraft}
          onFocus={() => { nameFocused.current = true; }}
          onBlur={() => {
            nameFocused.current = false;
            saveName();
          }}
          placeholder="Seu nome"
          placeholderTextColor={COLORS.gray}
          autoCapitalize="words"
          returnKeyType="done"
        />
        <Text style={styles.subtitle}>Toque na foto para trocar. O nome aparece nas tarefas.</Text>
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
            <Text style={styles.statIcon}>✅</Text>
            <View>
              <Text style={styles.statValue}>{tasksCompletedThisWeek} feitos</Text>
              <Text style={styles.statLabel}>nesta semana</Text>
            </View>
          </TouchableOpacity>
        </View>
      </Card>

      <Text style={styles.sectionTitle}>Pontos das tarefas</Text>
      <Card style={styles.settingsCard}>
        <Text style={styles.pointsHint}>
          No prazo, a tarefa ganha mais 5 pontos. Um valor personalizado na tarefa substitui o nível.
        </Text>
        <View style={styles.pointsRow}>
          <View style={styles.pointsField}>
            <Text style={styles.pointsLabel}>Baixa</Text>
            {isOwner ? (
              <TextInput
                style={styles.pointsInput}
                value={pointsBaixa}
                onChangeText={setPointsBaixa}
                keyboardType="number-pad"
              />
            ) : (
              <Text style={styles.pointsValue}>{space?.points_baixa ?? 10}</Text>
            )}
          </View>
          <View style={styles.pointsField}>
            <Text style={styles.pointsLabel}>Média</Text>
            {isOwner ? (
              <TextInput
                style={styles.pointsInput}
                value={pointsMedia}
                onChangeText={setPointsMedia}
                keyboardType="number-pad"
              />
            ) : (
              <Text style={styles.pointsValue}>{space?.points_media ?? 15}</Text>
            )}
          </View>
          <View style={styles.pointsField}>
            <Text style={styles.pointsLabel}>Alta</Text>
            {isOwner ? (
              <TextInput
                style={styles.pointsInput}
                value={pointsAlta}
                onChangeText={setPointsAlta}
                keyboardType="number-pad"
              />
            ) : (
              <Text style={styles.pointsValue}>{space?.points_alta ?? 20}</Text>
            )}
          </View>
        </View>
        {isOwner ? (
          <TouchableOpacity onPress={handleSavePoints} disabled={savingPoints}>
            <Text style={styles.savePoints}>{savingPoints ? 'Salvando...' : 'Salvar pontos'}</Text>
          </TouchableOpacity>
        ) : null}
      </Card>

      <Text style={styles.sectionTitle}>Conquistas</Text>
      <View style={styles.achievementsRow}>
        <AchievementCard
          icon={last?.icon ?? '🔒'}
          title={last?.title ?? 'Nenhuma'}
          subtitle={last ? last.subtitle : 'ainda'}
          locked={!last}
        />
        {next ? (
          <AchievementCard
            icon={next.icon}
            title={next.title}
            subtitle={`${Math.min(next.current, next.target)} de ${next.target}`}
            locked
          />
        ) : null}
        <TouchableOpacity style={styles.achievementTap} onPress={() => setShowAchievements(true)}>
          <Card style={styles.achievementCard}>
            <Text style={styles.achievementIcon}>👀</Text>
            <Text style={styles.achievementTitle}>Ver mais</Text>
            <Text style={styles.achievementSubtitle}>{evaluated.filter(item => item.unlocked).length} de {evaluated.length}</Text>
          </Card>
        </TouchableOpacity>
      </View>

      <Modal visible={showAchievements} transparent animationType="slide" onRequestClose={() => setShowAchievements(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Conquistas</Text>
              <TouchableOpacity onPress={() => setShowAchievements(false)}>
                <Text style={styles.modalClose}>Fechar</Text>
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={styles.modalList}>
              {evaluated.map(item => (
                <View key={item.id} style={[styles.modalItem, !item.unlocked && styles.lockedCard]}>
                  <Text style={styles.modalIcon}>{item.unlocked ? item.icon : '🔒'}</Text>
                  <View style={styles.modalItemText}>
                    <Text style={[styles.achievementTitle, styles.modalItemTitle]}>{item.title}</Text>
                    <Text style={[styles.achievementSubtitle, styles.modalItemTitle]}>{item.subtitle}</Text>
                  </View>
                  <Text style={styles.modalProgress}>
                    {item.unlocked ? 'Feita' : `${Math.min(item.current, item.target)}/${item.target}`}
                  </Text>
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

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
        <TouchableOpacity
          style={styles.settingRow}
          onPress={() => {
            Alert.alert('Tom dos lembretes', 'Como os lembretes devem falar com você?', [
              { text: 'Cancelar', style: 'cancel' },
              { text: 'Leve — um toque gentil', onPress: () => handleUpdateTone('leve') },
              { text: 'Firme — cobra quando atrasar', onPress: () => handleUpdateTone('firme') },
            ]);
          }}
        >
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

function AchievementCard({ icon, title, subtitle, locked }: { icon: string; title: string; subtitle: string; locked?: boolean }) {
  return (
    <Card style={[styles.achievementCard, locked && styles.lockedCard]}>
      <Text style={styles.achievementIcon}>{icon}</Text>
      <Text style={styles.achievementTitle} numberOfLines={2}>{title}</Text>
      <Text style={styles.achievementSubtitle} numberOfLines={2}>{subtitle}</Text>
    </Card>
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
  avatarButton: {
    position: 'relative',
  },
  cameraBadge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: COLORS.lightGray,
  },
  cameraBadgeText: {
    fontSize: 14,
  },
  name: {
    fontSize: 24,
    fontWeight: 'bold',
    color: COLORS.ink,
    marginTop: 16,
    textAlign: 'center',
    minWidth: 160,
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
    padding: 12,
  },
  achievementTap: {
    flex: 1,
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
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(28, 25, 23, 0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    maxHeight: '80%',
    backgroundColor: COLORS.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 16,
    paddingHorizontal: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: COLORS.ink,
  },
  modalClose: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.primary,
  },
  modalList: {
    paddingBottom: 32,
    gap: 8,
  },
  modalItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: 12,
  },
  modalIcon: {
    fontSize: 28,
  },
  modalItemText: {
    flex: 1,
  },
  modalItemTitle: {
    textAlign: 'left',
  },
  modalProgress: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.gray,
  },
  settingsCard: {
    marginBottom: 24,
  },
  pointsHint: {
    fontSize: 13,
    color: COLORS.gray,
    marginBottom: 12,
  },
  pointsRow: {
    flexDirection: 'row',
    gap: 12,
  },
  pointsField: {
    flex: 1,
  },
  pointsLabel: {
    fontSize: 13,
    color: COLORS.gray,
    marginBottom: 6,
  },
  pointsInput: {
    borderWidth: 1,
    borderColor: COLORS.lightGray,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: 16,
    color: COLORS.ink,
    backgroundColor: COLORS.white,
  },
  pointsValue: {
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.ink,
  },
  savePoints: {
    marginTop: 14,
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.primary,
    textAlign: 'center',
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
