import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Image, TouchableOpacity, Alert } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import { formatDateTime } from '../../lib/utils';
import Card from '../../components/Card';
import Avatar from '../../components/Avatar';
import Button from '../../components/Button';
import type { Task, TaskCompletion } from '../../lib/types';

export default function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [task, setTask] = useState<Task | null>(null);
  const [completions, setCompletions] = useState<TaskCompletion[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const router = useRouter();

  const loadData = async () => {
    if (!id) return;

    const { data: taskData } = await supabase
      .from('tasks')
      .select('*, assigned_profile:profiles!tasks_assigned_to_fkey(*), completed_profile:profiles!tasks_completed_by_fkey(*)')
      .eq('id', id)
      .single();

    if (taskData) {
      setTask(taskData);

      if (taskData.status === 'completed') {
        const { data: completionsData } = await supabase
          .from('task_completions')
          .select('*, profile:profiles(*)')
          .eq('task_id', id)
          .order('completed_at', { ascending: false });

        if (completionsData) {
          setCompletions(completionsData);
        }
      }
    }

    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, [id]);

  const handlePickImage = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permissão negada', 'Precisamos de acesso às suas fotos');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      quality: 0.7,
    });

    if (!result.canceled && result.assets[0]) {
      await uploadPhoto(result.assets[0].uri);
    }
  };

  const uploadPhoto = async (uri: string) => {
    if (!task) return;

    setUploading(true);

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setUploading(false);
      return;
    }

    const fileName = `${user.id}/${task.id}/${Date.now()}.jpg`;
    
    const response = await fetch(uri);
    const blob = await response.blob();
    const arrayBuffer = await blob.arrayBuffer();

    const { error: uploadError } = await supabase.storage
      .from('task-photos')
      .upload(fileName, arrayBuffer, {
        contentType: 'image/jpeg',
      });

    if (uploadError) {
      setUploading(false);
      Alert.alert('Erro', uploadError.message || 'Não foi possível fazer upload da foto');
      return;
    }

    const { data: completionId, error: completeError } = await supabase
      .rpc('complete_task', {
        p_task_id: task.id,
        p_photo_path: fileName
      });

    setUploading(false);

    if (completeError) {
      Alert.alert('Erro', completeError.message || 'Não foi possível completar a tarefa');
    } else if (completionId) {
      loadData();
    }
  };

  if (loading || !task) {
    return (
      <View style={styles.container}>
        <Text style={styles.loadingText}>Carregando...</Text>
      </View>
    );
  }

  const latestCompletion = completions[0];

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
          <Text style={styles.backText}>← Hoje</Text>
        </TouchableOpacity>

        {task.status === 'pending' && (
          <TouchableOpacity
            style={styles.editButton}
            onPress={() => router.push(`/task/edit/${task.id}`)}
          >
            <Text style={styles.editButtonText}>Editar</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={styles.title}>{task.title}</Text>

      <View style={styles.badges}>
        <View style={[styles.badge, task.status === 'completed' && styles.completedBadge]}>
          <Text style={[styles.badgeText, task.status === 'completed' && styles.completedBadgeText]}>
            {task.status === 'completed' ? 'Feito' : task.type === 'casa' ? 'Casa' : 'Pessoal'}
          </Text>
        </View>
      </View>

      {task.status === 'completed' && task.completed_profile && (
        <Card style={styles.completionCard}>
          <View style={styles.completionHeader}>
            <Avatar
              name={task.completed_profile.full_name}
              color={task.completed_profile.avatar_color}
              size={48}
            />
            <View style={styles.completionInfo}>
              <Text style={styles.completionTitle}>
                Feito por {task.completed_profile.full_name?.split(' ')[0]}
              </Text>
              {latestCompletion && (
                <Text style={styles.completionPoints}>+{latestCompletion.points_awarded} pts</Text>
              )}
            </View>
          </View>

          {latestCompletion?.photo_path && (
            <View style={styles.photoSection}>
              <Text style={styles.photoLabel}>Foto da tarefa</Text>
              <View style={styles.photoPlaceholder}>
                <Text style={styles.photoPlaceholderText}>📷 Foto anexada</Text>
              </View>
              <Text style={styles.photoTime}>
                Enviada {formatDateTime(latestCompletion.completed_at)}
              </Text>
            </View>
          )}
        </Card>
      )}

      <Card style={styles.detailsCard}>
        <View style={styles.detailRow}>
          <Text style={styles.detailLabel}>Lembrete</Text>
          <Text style={styles.detailValue}>
            {task.due_date ? formatDateTime(task.due_date) : 'Sem lembrete'}
          </Text>
        </View>
        <View style={styles.detailRow}>
          <Text style={styles.detailLabel}>Prazo</Text>
          <Text style={styles.detailValue}>
            {task.due_date ? formatDateTime(task.due_date) : 'Sem prazo'}
          </Text>
        </View>
      </Card>

      <Card style={styles.historyCard}>
        <Text style={styles.historyTitle}>Histórico</Text>
        <View style={styles.historyList}>
          {task.status === 'completed' && task.completed_profile && (
            <View style={styles.historyItem}>
              <Text style={styles.historyNumber}>1</Text>
              <View style={styles.historyContent}>
                <Text style={styles.historyText}>
                  {task.completed_profile.full_name?.split(' ')[0]} concluiu a tarefa
                </Text>
                <Text style={styles.historyTime}>
                  {task.completed_at ? formatDateTime(task.completed_at) : ''}
                </Text>
              </View>
            </View>
          )}
          <View style={styles.historyItem}>
            <Text style={styles.historyNumber}>{task.status === 'completed' ? '2' : '1'}</Text>
            <View style={styles.historyContent}>
              <Text style={styles.historyText}>Você criou a tarefa</Text>
              <Text style={styles.historyTime}>{formatDateTime(task.created_at)}</Text>
            </View>
          </View>
        </View>
      </Card>

      {task.status === 'pending' && task.type === 'casa' && (
        <Button
          title="Adicionar foto"
          onPress={handlePickImage}
          loading={uploading}
          style={styles.button}
        />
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
  loadingText: {
    textAlign: 'center',
    marginTop: 48,
    fontSize: 16,
    color: COLORS.gray,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  backButton: {
    flex: 1,
  },
  backText: {
    fontSize: 16,
    color: COLORS.primary,
    fontWeight: '600',
  },
  editButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  editButtonText: {
    color: COLORS.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  title: {
    fontSize: 32,
    fontWeight: 'bold',
    color: COLORS.ink,
    marginBottom: 16,
  },
  badges: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 24,
  },
  badge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: COLORS.white,
  },
  completedBadge: {
    backgroundColor: COLORS.success,
  },
  badgeText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.ink,
  },
  completedBadgeText: {
    color: COLORS.white,
  },
  completionCard: {
    marginBottom: 16,
  },
  completionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
  },
  completionInfo: {
    flex: 1,
  },
  completionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.ink,
    marginBottom: 4,
  },
  completionPoints: {
    fontSize: 14,
    fontWeight: 'bold',
    color: COLORS.gold,
  },
  photoSection: {
    marginTop: 16,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: COLORS.lightGray,
  },
  photoLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.ink,
    marginBottom: 8,
  },
  photoPlaceholder: {
    backgroundColor: COLORS.lightGray,
    borderRadius: 12,
    height: 200,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  photoPlaceholderText: {
    fontSize: 16,
    color: COLORS.gray,
  },
  photoTime: {
    fontSize: 12,
    color: COLORS.gray,
  },
  detailsCard: {
    marginBottom: 16,
  },
  detailRow: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.lightGray,
  },
  detailLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.ink,
    marginBottom: 4,
  },
  detailValue: {
    fontSize: 16,
    color: COLORS.gray,
  },
  historyCard: {
    marginBottom: 16,
  },
  historyTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: COLORS.ink,
    marginBottom: 16,
  },
  historyList: {
    gap: 16,
  },
  historyItem: {
    flexDirection: 'row',
    gap: 12,
  },
  historyNumber: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.ink,
    width: 24,
  },
  historyContent: {
    flex: 1,
  },
  historyText: {
    fontSize: 14,
    color: COLORS.ink,
    marginBottom: 2,
  },
  historyTime: {
    fontSize: 12,
    color: COLORS.gray,
  },
  button: {
    marginTop: 8,
  },
});
