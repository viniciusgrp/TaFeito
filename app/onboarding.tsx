import React, { useState } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView, TouchableOpacity, Alert } from 'react-native';
import { sessionUserId, supabase } from '../lib/supabase';
import { COLORS } from '../lib/constants';
import Button from '../components/Button';
import Card from '../components/Card';
import { useAuth } from '../contexts/AuthContext';
import { useTopPadding } from '../components/useTopPadding';

type ReminderTone = 'leve' | 'firme';

export default function OnboardingScreen() {
  const [step, setStep] = useState<'choice' | 'create' | 'join' | 'tone'>('choice');
  const [spaceName, setSpaceName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [reminderTone, setReminderTone] = useState<ReminderTone>('leve');
  const [loading, setLoading] = useState(false);
  const { refreshMembership } = useAuth();
  const topPadding = useTopPadding(12);

  const handleCreateSpace = async () => {
    if (!spaceName.trim()) {
      Alert.alert('Erro', 'Digite um nome para o espaço');
      return;
    }

    setLoading(true);

    const { data: spaceId, error } = await supabase
      .rpc('create_space', {
        p_name: spaceName.trim()
      });

    setLoading(false);

    if (error) {
      Alert.alert('Erro', error.message || 'Não foi possível criar o espaço');
    } else if (spaceId) {
      setStep('tone');
    }
  };

  const handleJoinSpace = async () => {
    if (!inviteCode.trim()) {
      Alert.alert('Erro', 'Digite o código do convite');
      return;
    }

    setLoading(true);

    const { data: spaceId, error } = await supabase
      .rpc('join_space_by_invite', {
        p_invite_code: inviteCode.trim().toUpperCase()
      });

    setLoading(false);

    if (error) {
      Alert.alert('Erro', error.message || 'Não foi possível entrar no espaço');
    } else if (spaceId) {
      setStep('tone');
    }
  };

  const handleFinishOnboarding = async () => {
    setLoading(true);
    const userId = await sessionUserId();

    if (!userId) {
      setLoading(false);
      return;
    }

    const { error } = await supabase
      .from('profiles')
      .update({ reminder_tone: reminderTone })
      .eq('id', userId);

    if (error) {
      setLoading(false);
      Alert.alert('Erro', 'Não foi possível salvar suas preferências');
    } else {
      // P1-3: Refresh membership and let layout effect navigate when hasSpace becomes true
      await refreshMembership();
      setLoading(false);
      // Layout effect will navigate to /(tabs) once hasSpace === true
    }
  };

  if (step === 'tone') {
    return (
      <View style={styles.container}>
        <ScrollView contentContainerStyle={[styles.scrollContent, { paddingTop: topPadding }]}>
          <Text style={styles.title}>Tom dos lembretes</Text>

          <View style={styles.toneContainer}>
            <TouchableOpacity
              style={[
                styles.toneCard,
                reminderTone === 'leve' && styles.toneCardActive,
              ]}
              onPress={() => setReminderTone('leve')}
            >
              <Text style={styles.toneTitle}>Leve</Text>
              <Text style={styles.toneDescription}>Um toque gentil</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.toneCard,
                reminderTone === 'firme' && styles.toneCardActive,
              ]}
              onPress={() => setReminderTone('firme')}
            >
              <Text style={styles.toneTitle}>Firme</Text>
              <Text style={styles.toneDescription}>Cobra quando atrasar</Text>
            </TouchableOpacity>
          </View>

          <Button
            title="Começar"
            onPress={handleFinishOnboarding}
            loading={loading}
            style={styles.button}
          />
        </ScrollView>
      </View>
    );
  }

  if (step === 'create') {
    return (
      <View style={styles.container}>
        <ScrollView contentContainerStyle={[styles.scrollContent, { paddingTop: topPadding }]}>
          <TouchableOpacity onPress={() => setStep('choice')} style={styles.backButton}>
            <Text style={styles.backText}>← Voltar</Text>
          </TouchableOpacity>

          <Text style={styles.title}>Criar o seu espaço</Text>
          <Text style={styles.subtitle}>Dê um nome para o seu espaço</Text>

          <TextInput
            style={styles.input}
            placeholder="Nome do espaço (ex: Nossa casa)"
            value={spaceName}
            onChangeText={setSpaceName}
            placeholderTextColor={COLORS.gray}
          />

          <Button
            title="Criar espaço"
            onPress={handleCreateSpace}
            loading={loading}
            style={styles.button}
          />
        </ScrollView>
      </View>
    );
  }

  if (step === 'join') {
    return (
      <View style={styles.container}>
        <ScrollView contentContainerStyle={[styles.scrollContent, { paddingTop: topPadding }]}>
          <TouchableOpacity onPress={() => setStep('choice')} style={styles.backButton}>
            <Text style={styles.backText}>← Voltar</Text>
          </TouchableOpacity>

          <Text style={styles.title}>Entrar com convite</Text>
          <Text style={styles.subtitle}>Use o código que alguém te enviou</Text>

          <TextInput
            style={styles.input}
            placeholder="Código do convite"
            value={inviteCode}
            onChangeText={setInviteCode}
            autoCapitalize="characters"
            placeholderTextColor={COLORS.gray}
          />

          <Button
            title="Entrar no espaço"
            onPress={handleJoinSpace}
            loading={loading}
            style={styles.button}
          />
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={[styles.scrollContent, { paddingTop: topPadding }]}>
        <View style={styles.header}>
          <Text style={styles.emoji}>✅</Text>
          <Text style={styles.appName}>Tá Feito</Text>
          <Text style={styles.tagline}>Tarefas da casa e da vida, no prazo.</Text>
        </View>

        <Text style={styles.choiceTitle}>Vamos começar</Text>
        <Text style={styles.subtitle}>Crie sua conta e escolha como entrar.</Text>

        <TouchableOpacity onPress={() => setStep('create')}>
          <Card style={styles.optionCard}>
            <View style={styles.iconCircle}>
              <Text style={styles.icon}>🏠</Text>
            </View>
            <View style={styles.optionContent}>
              <Text style={styles.optionTitle}>Criar o seu espaço</Text>
              <Text style={styles.optionDescription}>Um espaço só seu ou para a família</Text>
            </View>
          </Card>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => setStep('join')}>
          <Card style={styles.optionCard}>
            <View style={styles.iconCircle}>
              <Text style={styles.icon}>🔑</Text>
            </View>
            <View style={styles.optionContent}>
              <Text style={styles.optionTitle}>Entrar com convite</Text>
              <Text style={styles.optionDescription}>Use o código que alguém te enviou</Text>
            </View>
          </Card>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  scrollContent: {
    flexGrow: 1,
    padding: 24,
  },
  header: {
    alignItems: 'center',
    marginBottom: 32,
    marginTop: 8,
  },
  emoji: {
    fontSize: 56,
    marginBottom: 16,
  },
  appName: {
    fontSize: 32,
    fontWeight: 'bold',
    color: COLORS.ink,
    marginBottom: 8,
  },
  tagline: {
    fontSize: 16,
    color: COLORS.gray,
    textAlign: 'center',
  },
  backButton: {
    marginBottom: 24,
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
    marginBottom: 8,
  },
  choiceTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: COLORS.ink,
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 16,
    color: COLORS.gray,
    marginBottom: 24,
  },
  input: {
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: 16,
    fontSize: 16,
    color: COLORS.ink,
    marginBottom: 16,
  },
  button: {
    marginTop: 8,
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    padding: 20,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  icon: {
    fontSize: 28,
  },
  optionContent: {
    flex: 1,
  },
  optionTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: COLORS.ink,
    marginBottom: 4,
  },
  optionDescription: {
    fontSize: 14,
    color: COLORS.gray,
  },
  toneContainer: {
    flexDirection: 'row',
    gap: 16,
    marginBottom: 32,
  },
  toneCard: {
    flex: 1,
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: 20,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  toneCardActive: {
    borderColor: COLORS.primary,
  },
  toneTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: COLORS.ink,
    marginBottom: 4,
  },
  toneDescription: {
    fontSize: 14,
    color: COLORS.gray,
  },
});
