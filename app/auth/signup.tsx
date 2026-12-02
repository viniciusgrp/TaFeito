import React, { useState } from 'react';
import { View, Text, TextInput, StyleSheet, TouchableOpacity, Alert, KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { useRouter, Link } from 'expo-router';
import * as Linking from 'expo-linking';
import { supabase } from '../../lib/supabase';
import { COLORS, AVATAR_COLORS } from '../../lib/constants';
import Button from '../../components/Button';
import { useTopPadding } from '../../components/useTopPadding';

export default function SignupScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const topPadding = useTopPadding(12);

  const handleSignup = async () => {
    if (!email || !password || !fullName) {
      Alert.alert('Erro', 'Preencha todos os campos');
      return;
    }

    setLoading(true);

    const { data: authData, error: authError } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { full_name: fullName.trim() },
        emailRedirectTo: Linking.createURL('auth/confirm'),
      },
    });

    if (authError) {
      setLoading(false);
      Alert.alert('Erro ao criar conta', authError.message);
      return;
    }

    if (!authData.session?.user.email_confirmed_at) {
      setLoading(false);
      router.replace({ pathname: '/auth/confirmar', params: { email: email.trim() } });
      return;
    }

    if (authData.user) {
      // Update profile with full name (profile is auto-created by trigger)
      const { error: profileError } = await supabase
        .from('profiles')
        .update({
          full_name: fullName.trim(),
        })
        .eq('id', authData.user.id);

      setLoading(false);

      if (profileError) {
        Alert.alert('Aviso', 'Conta criada. Por favor, faça login para continuar.');
        router.replace('/auth/login');
      } else {
        // Will be redirected to onboarding by root layout
      }
    } else {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView contentContainerStyle={[styles.scrollContent, { paddingTop: topPadding }]}>
        <View style={styles.content}>
          <View style={styles.header}>
            <Text style={styles.emoji}>✅</Text>
            <Text style={styles.appName}>Tá Feito</Text>
            <Text style={styles.subtitle}>Vamos começar</Text>
            <Text style={styles.tagline}>Crie sua conta e escolha como entrar.</Text>
          </View>

          <View style={styles.form}>
            <TextInput
              style={styles.input}
              placeholder="Nome completo"
              value={fullName}
              onChangeText={setFullName}
              autoCapitalize="words"
              placeholderTextColor={COLORS.gray}
            />
            <TextInput
              style={styles.input}
              placeholder="Email"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              placeholderTextColor={COLORS.gray}
            />
            <TextInput
              style={styles.input}
              placeholder="Senha"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="password-new"
              placeholderTextColor={COLORS.gray}
            />

            <Button
              title="Criar conta"
              onPress={handleSignup}
              loading={loading}
              style={styles.button}
            />

            <Link href="/auth/login" asChild>
              <TouchableOpacity style={styles.linkButton}>
                <Text style={styles.linkText}>Já tenho conta</Text>
              </TouchableOpacity>
            </Link>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  scrollContent: {
    flexGrow: 1,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  header: {
    alignItems: 'center',
    marginBottom: 48,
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
  subtitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: COLORS.ink,
    marginBottom: 8,
  },
  tagline: {
    fontSize: 16,
    color: COLORS.gray,
    textAlign: 'center',
  },
  form: {
    gap: 16,
  },
  input: {
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: 16,
    fontSize: 16,
    color: COLORS.ink,
  },
  button: {
    marginTop: 8,
  },
  linkButton: {
    alignItems: 'center',
    padding: 16,
  },
  linkText: {
    color: COLORS.primary,
    fontSize: 16,
    fontWeight: '600',
  },
});
