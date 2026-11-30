import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView, TouchableOpacity, Switch, Platform, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import DateTimePicker from '@react-native-community/datetimepicker';
import { supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import Button from '../../components/Button';
import Avatar from '../../components/Avatar';
import type { Profile, SpaceMember, TaskType, TaskRecurrence, TaskPriority } from '../../lib/types';

export default function NewTaskScreen() {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<TaskType>('casa');
  const [assignedTo, setAssignedTo] = useState<string | null>(null);
  const [anyoneCanComplete, setAnyoneCanComplete] = useState(false);
  const [dueDate, setDueDate] = useState(new Date());
  const [dueTime, setDueTime] = useState(new Date());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [recurrence, setRecurrence] = useState<TaskRecurrence>('nao_repete');
  const [priority, setPriority] = useState<TaskPriority>('media');
  const [reminderEnabled, setReminderEnabled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [spaceMembers, setSpaceMembers] = useState<SpaceMember[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string>('');
  const [spaceId, setSpaceId] = useState<string>('');
  
  const router = useRouter();

  useEffect(() => {
    loadSpaceMembers();
  }, []);

  const loadSpaceMembers = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    setCurrentUserId(user.id);

    const { data: memberData } = await supabase
      .from('space_members')
      .select('*')
      .eq('user_id', user.id)
      .order('joined_at', { ascending: false })
      .limit(1)
      .single();

    if (memberData) {
      setSpaceId(memberData.space_id);
      setAssignedTo(user.id);

      const { data: members } = await supabase
        .from('space_members')
        .select('*, profile:profiles(*)')
        .eq('space_id', memberData.space_id);

      if (members) {
        setSpaceMembers(members);
      }
    }
  };

  const handleCreateTask = async () => {
    if (!title.trim()) {
      Alert.alert('Erro', 'Digite um título para a tarefa');
      return;
    }

    if (!spaceId) {
      Alert.alert('Erro', 'Nenhum espaço encontrado');
      return;
    }

    setLoading(true);

    const combinedDateTime = new Date(dueDate);
    combinedDateTime.setHours(dueTime.getHours(), dueTime.getMinutes());

    const { error } = await supabase
      .from('tasks')
      .insert({
        space_id: spaceId,
        title: title.trim(),
        type,
        assigned_to: anyoneCanComplete ? null : assignedTo,
        anyone_can_complete: anyoneCanComplete,
        due_date: combinedDateTime.toISOString(),
        recurrence,
        priority,
        reminder_enabled: reminderEnabled,
        reminder_time: reminderEnabled ? dueTime.toTimeString().split(' ')[0] : null,
        created_by: currentUserId,
      });

    setLoading(false);

    if (error) {
      Alert.alert('Erro', 'Não foi possível criar a tarefa');
    } else {
      router.back();
    }
  };

  const selectedMember = spaceMembers.find(m => m.user_id === assignedTo);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Nova tarefa</Text>

      <Text style={styles.label}>Título</Text>
      <TextInput
        style={styles.input}
        placeholder="Ex: Lavar a pia"
        value={title}
        onChangeText={setTitle}
        placeholderTextColor={COLORS.gray}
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
      <View style={styles.buttonGroup}>
        <TouchableOpacity
          style={[styles.choiceButton, recurrence === 'nao_repete' && styles.choiceButtonActive]}
          onPress={() => setRecurrence('nao_repete')}
        >
          <Text style={[styles.choiceButtonText, recurrence === 'nao_repete' && styles.choiceButtonTextActive]}>
            Não repete
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.choiceButton, recurrence === 'diaria' && styles.choiceButtonActive]}
          onPress={() => setRecurrence('diaria')}
        >
          <Text style={[styles.choiceButtonText, recurrence === 'diaria' && styles.choiceButtonTextActive]}>
            Diária
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.choiceButton, recurrence === 'semanal' && styles.choiceButtonActive]}
          onPress={() => setRecurrence('semanal')}
        >
          <Text style={[styles.choiceButtonText, recurrence === 'semanal' && styles.choiceButtonTextActive]}>
            Semanal
          </Text>
        </TouchableOpacity>
      </View>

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
        title="Criar tarefa"
        onPress={handleCreateTask}
        loading={loading}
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
  input: {
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: 16,
    fontSize: 16,
    color: COLORS.ink,
  },
  buttonGroup: {
    flexDirection: 'row',
    gap: 12,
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
