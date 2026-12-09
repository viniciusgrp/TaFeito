import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView, TouchableOpacity, Switch, Platform, Alert } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import DateTimePicker from '@react-native-community/datetimepicker';
import { sessionUserId, supabase } from '../../../lib/supabase';
import { COLORS, POINTS } from '../../../lib/constants';
import { parseCustomPoints } from '../../../lib/points';
import { recurrenceFields } from '../../../lib/recurrence';
import { syncNotifications } from '../../../lib/notifications';
import Button from '../../../components/Button';
import Avatar from '../../../components/Avatar';
import { useTopPadding } from '../../../components/useTopPadding';
import type { Profile, SpaceMember, TaskType, TaskRecurrence, TaskPriority, Task } from '../../../lib/types';

export default function EditTaskScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [task, setTask] = useState<Task | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<TaskType>('casa');
  const [assignedTo, setAssignedTo] = useState<string | null>(null);
  const [anyoneCanComplete, setAnyoneCanComplete] = useState(false);
  const [dueDate, setDueDate] = useState(new Date());
  const [dueTime, setDueTime] = useState(new Date());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [recurrence, setRecurrence] = useState<TaskRecurrence>('nao_repete');
  const [repeatDays, setRepeatDays] = useState('2');
  const [priority, setPriority] = useState<TaskPriority>('media');
  const [customPoints, setCustomPoints] = useState('');
  const [levelPoints, setLevelPoints] = useState(POINTS);
  const [reminderEnabled, setReminderEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [spaceMembers, setSpaceMembers] = useState<SpaceMember[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string>('');
  
  const router = useRouter();
  const topPadding = useTopPadding(12);

  useEffect(() => {
    loadTask();
  }, [id]);

  const loadTask = async () => {
    if (!id) return;

    const [userId, taskResult] = await Promise.all([
      sessionUserId(),
      supabase.from('tasks').select('*').eq('id', id).single(),
    ]);
    if (userId) setCurrentUserId(userId);
    const taskData = taskResult.data;

    if (taskData) {
      setTask(taskData);
      setTitle(taskData.title);
      setDescription(taskData.description ?? '');
      setType(taskData.type);
      setAssignedTo(taskData.assigned_to);
      setAnyoneCanComplete(taskData.anyone_can_complete);
      
      if (taskData.due_date) {
        const dueDateTime = new Date(taskData.due_date);
        setDueDate(dueDateTime);
        setDueTime(dueDateTime);
      }
      
      setRecurrence(taskData.recurrence);
      setRepeatDays(taskData.recurrence_interval ? String(taskData.recurrence_interval) : '2');
      setPriority(taskData.priority);
      setCustomPoints(taskData.custom_points ? String(taskData.custom_points) : '');
      setReminderEnabled(taskData.reminder_enabled);

      const [membersResult, spaceResult] = await Promise.all([
        supabase
          .from('space_members')
          .select('*, profile:profiles(*)')
          .eq('space_id', taskData.space_id),
        supabase
          .from('spaces')
          .select('points_baixa, points_media, points_alta')
          .eq('id', taskData.space_id)
          .single(),
      ]);

      if (membersResult.data) {
        setSpaceMembers(membersResult.data);
      }

      if (spaceResult.data) {
        setLevelPoints({
          baixa: spaceResult.data.points_baixa,
          media: spaceResult.data.points_media,
          alta: spaceResult.data.points_alta,
          onTimeBonus: POINTS.onTimeBonus,
        });
      }
    }

    setLoading(false);
  };

  const handleUpdateTask = async () => {
    if (!title.trim()) {
      Alert.alert('Erro', 'Digite um título para a tarefa');
      return;
    }

    if (!task) return;

    const parsedPoints = parseCustomPoints(customPoints);
    if (parsedPoints === 'invalid') {
      Alert.alert('Pontos inválidos', 'Use um número inteiro maior que zero, ou deixe em branco');
      return;
    }

    const schedule = recurrenceFields(recurrence, repeatDays);
    if (!schedule) {
      Alert.alert('Repetição inválida', 'Informe de 1 a 365 dias');
      return;
    }

    const save = async (replaceFollowing: boolean) => {
      setSaving(true);
      const combinedDateTime = new Date(dueDate);
      combinedDateTime.setHours(dueTime.getHours(), dueTime.getMinutes());

      const { error } = await supabase
        .from('tasks')
        .update({
          title: title.trim(),
          description: description.trim() || null,
          type,
          assigned_to: anyoneCanComplete ? null : assignedTo,
          anyone_can_complete: anyoneCanComplete,
          due_date: combinedDateTime.toISOString(),
          recurrence: schedule.recurrence,
          recurrence_interval: schedule.recurrence_interval,
          priority,
          custom_points: parsedPoints,
          reminder_enabled: reminderEnabled,
          reminder_time: reminderEnabled ? dueTime.toTimeString().split(' ')[0] : null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', task.id);

      if (error) {
        setSaving(false);
        Alert.alert('Erro', error.message || 'Não foi possível atualizar a tarefa');
        return;
      }

      if (schedule.recurrence !== 'nao_repete' && (replaceFollowing || (task.recurrence === 'nao_repete' && !task.parent_task_id))) {
        const { error: repeatError } = await supabase.rpc('materialize_task_occurrences', {
          p_task_id: task.id,
          p_replace_following: replaceFollowing,
        });
        if (repeatError) {
          setSaving(false);
          syncNotifications();
          Alert.alert('Erro', 'A tarefa foi salva, mas a repetição não foi atualizada');
          return;
        }
      }

      setSaving(false);
      syncNotifications();
      router.back();
    };

    const repeats = task.recurrence !== 'nao_repete' || task.parent_task_id || schedule.recurrence !== 'nao_repete';
    if (!repeats) {
      save(false);
      return;
    }

    Alert.alert('Salvar repetição', 'Aplicar a alteração em quais dias?', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Só esta', onPress: () => save(false) },
      { text: 'Esta e as próximas', onPress: () => save(true) },
    ]);
  };

  if (loading || !task) {
    return (
      <View style={styles.container}>
        <Text style={styles.loadingText}>Carregando...</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, { paddingTop: topPadding }]}>
      <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
        <Text style={styles.backText}>← Cancelar</Text>
      </TouchableOpacity>

      <Text style={styles.title}>Editar tarefa</Text>

      <Text style={styles.label}>Título</Text>
      <TextInput
        style={styles.input}
        placeholder="Ex: Lavar a pia"
        value={title}
        onChangeText={setTitle}
        placeholderTextColor={COLORS.gray}
      />

      <Text style={styles.label}>Descrição</Text>
      <TextInput
        style={[styles.input, styles.textArea]}
        placeholder="Detalhes opcionais"
        value={description}
        onChangeText={setDescription}
        placeholderTextColor={COLORS.gray}
        multiline
      />

      <Text style={styles.label}>Tipo</Text>
      <View style={styles.buttonGroup}>
        <TouchableOpacity
          style={[styles.choiceButton, type === 'casa' && styles.choiceButtonActive]}
          onPress={() => setType('casa')}
        >
          <Text style={[styles.choiceButtonText, type === 'casa' && styles.choiceButtonTextActive]}>
            Casa
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.choiceButton, type === 'pessoal' && styles.choiceButtonActive]}
          onPress={() => setType('pessoal')}
        >
          <Text style={[styles.choiceButtonText, type === 'pessoal' && styles.choiceButtonTextActive]}>
            Pessoal
          </Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.label}>Responsável</Text>
      <View style={styles.avatarGroup}>
        {spaceMembers.map(member => (
          <TouchableOpacity
            key={member.user_id}
            onPress={() => {
              setAssignedTo(member.user_id);
              setAnyoneCanComplete(false);
            }}
          >
            <View style={[
              styles.avatarContainer,
              assignedTo === member.user_id && !anyoneCanComplete && styles.avatarContainerActive
            ]}>
              <Avatar
                name={member.profile?.full_name || null}
                color={member.profile?.avatar_color}
                avatarPath={member.profile?.avatar_path}
                size={48}
              />
              <Text style={styles.avatarLabel}>
                {member.user_id === currentUserId ? 'Você' : member.profile?.full_name?.split(' ')[0] || '?'}
              </Text>
            </View>
          </TouchableOpacity>
        ))}
        <TouchableOpacity onPress={() => setAnyoneCanComplete(true)}>
          <View style={[
            styles.avatarContainer,
            anyoneCanComplete && styles.avatarContainerActive
          ]}>
            <Avatar name="?" size={48} color={COLORS.lightGray} />
            <Text style={styles.avatarLabel}>Qualquer um</Text>
          </View>
        </TouchableOpacity>
      </View>

      <Text style={styles.label}>Prazo</Text>
      <TouchableOpacity
        style={styles.dateTimeButton}
        onPress={() => setShowDatePicker(true)}
      >
        <Text style={styles.dateTimeText}>
          🗓️ {dueDate.toLocaleDateString('pt-BR')}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.dateTimeButton}
        onPress={() => setShowTimePicker(true)}
      >
        <Text style={styles.dateTimeText}>
          🕐 {dueTime.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
        </Text>
      </TouchableOpacity>

      {showDatePicker && (
        <DateTimePicker
          value={dueDate}
          mode="date"
          display="default"
          onChange={(event, date) => {
            setShowDatePicker(Platform.OS === 'ios');
            if (date) setDueDate(date);
          }}
        />
      )}

      {showTimePicker && (
        <DateTimePicker
          value={dueTime}
          mode="time"
          display="default"
          onChange={(event, time) => {
            setShowTimePicker(Platform.OS === 'ios');
            if (time) setDueTime(time);
          }}
        />
      )}

      <Text style={styles.label}>Recorrência</Text>
      <View style={styles.recurrenceGroup}>
        {([
          ['nao_repete', 'Não repete'],
          ['diaria', 'Diária'],
          ['semanal', 'Semanal'],
          ['mensal', 'Mensal'],
          ['personalizada', 'A cada'],
        ] as const).map(([value, label]) => (
          <TouchableOpacity
            key={value}
            style={[styles.recurrenceChip, recurrence === value && styles.choiceButtonActive]}
            onPress={() => setRecurrence(value)}
          >
            <Text style={[styles.choiceButtonText, recurrence === value && styles.choiceButtonTextActive]}>
              {label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      {recurrence === 'personalizada' ? (
        <TextInput
          style={styles.input}
          placeholder="Quantos dias entre uma e outra"
          value={repeatDays}
          onChangeText={setRepeatDays}
          keyboardType="number-pad"
          placeholderTextColor={COLORS.gray}
        />
      ) : null}

      <Text style={styles.label}>Prioridade</Text>
      <View style={styles.buttonGroup}>
        <TouchableOpacity
          style={[styles.choiceButton, priority === 'baixa' && styles.choiceButtonActive]}
          onPress={() => setPriority('baixa')}
        >
          <Text style={[styles.choiceButtonText, priority === 'baixa' && styles.choiceButtonTextActive]}>
            Baixa
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.choiceButton, priority === 'media' && styles.choiceButtonActive]}
          onPress={() => setPriority('media')}
        >
          <Text style={[styles.choiceButtonText, priority === 'media' && styles.choiceButtonTextActive]}>
            Média
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.choiceButton, priority === 'alta' && styles.choiceButtonActive]}
          onPress={() => setPriority('alta')}
        >
          <Text style={[styles.choiceButtonText, priority === 'alta' && styles.choiceButtonTextActive]}>
            Alta
          </Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.hint}>
        Baixa {levelPoints.baixa} · Média {levelPoints.media} · Alta {levelPoints.alta}. No prazo, +{levelPoints.onTimeBonus}.
      </Text>

      <Text style={styles.label}>Pontos personalizados</Text>
      <TextInput
        style={styles.input}
        placeholder="Opcional — substitui o valor do nível"
        value={customPoints}
        onChangeText={setCustomPoints}
        keyboardType="number-pad"
        placeholderTextColor={COLORS.gray}
      />

      <View style={styles.switchRow}>
        <Text style={styles.label}>Lembrete</Text>
        <Switch
          value={reminderEnabled}
          onValueChange={setReminderEnabled}
          trackColor={{ false: COLORS.lightGray, true: COLORS.primary }}
          thumbColor={COLORS.white}
        />
      </View>

      <Button
        title="Salvar alterações"
        onPress={handleUpdateTask}
        loading={saving}
        style={styles.button}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  content: {
    padding: 24,
    paddingBottom: 48,
  },
  loadingText: {
    textAlign: 'center',
    marginTop: 48,
    fontSize: 16,
    color: COLORS.gray,
  },
  backButton: {
    marginBottom: 16,
  },
  backText: {
    fontSize: 16,
    color: COLORS.primary,
    fontWeight: '600',
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: COLORS.ink,
    marginBottom: 24,
  },
  label: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.ink,
    marginBottom: 8,
    marginTop: 16,
  },
  hint: {
    fontSize: 13,
    color: COLORS.gray,
    marginTop: 8,
  },
  input: {
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: 16,
    fontSize: 16,
    color: COLORS.ink,
  },
  textArea: {
    minHeight: 96,
    textAlignVertical: 'top',
  },
  buttonGroup: {
    flexDirection: 'row',
    gap: 12,
  },
  recurrenceGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  recurrenceChip: {
    backgroundColor: COLORS.white,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  choiceButton: {
    flex: 1,
    backgroundColor: COLORS.white,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  choiceButtonActive: {
    backgroundColor: COLORS.primary,
  },
  choiceButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.ink,
  },
  choiceButtonTextActive: {
    color: COLORS.white,
  },
  avatarGroup: {
    flexDirection: 'row',
    gap: 16,
    flexWrap: 'wrap',
  },
  avatarContainer: {
    alignItems: 'center',
    padding: 8,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  avatarContainerActive: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.white,
  },
  avatarLabel: {
    fontSize: 12,
    color: COLORS.ink,
    marginTop: 4,
  },
  dateTimeButton: {
    backgroundColor: COLORS.white,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  },
  dateTimeText: {
    fontSize: 16,
    color: COLORS.ink,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 16,
  },
  button: {
    marginTop: 24,
  },
});
