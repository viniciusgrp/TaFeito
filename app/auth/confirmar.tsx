import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert, ScrollView } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import { supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import Button from '../../components/Button';
import { useTopPadding } from '../../components/useTopPadding';

export default function ConfirmEmailScreen() {
  const { email: emailParam } = useLocalSearchParams<{ email?: string }>();
  const email = typeof emailParam === 'string' ? emailParam : '';
  const [sending, setSending] = useState(false);
  const router = useRouter();
  const topPadding = useTopPadding(12);

  const resend = async () => {
    if (!email) {
      Alert.alert('E-mail', 'Volte ao cadastro e informe o e-mail de novo.');
      return;
    }

    setSending(true);
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: Linking.createURL('auth/confirm') },
    });
    setSending(false);

    if (error) {
      Alert.alert('Erro', error.message || 'Não foi possível reenviar o e-mail');
      return;
    }

    Alert.alert('E-mail enviado', 'Abra o botão do e-mail neste aparelho para confirmar a conta.');
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, { paddingTop: topPadding }]}>
      <Text style={styles.emoji}>✉️</Text>
      <Text style={styles.title}>Confirme seu e-mail</Text>
      <Text style={styles.text}>
        Você precisa confirmar o e-mail para usar a conta.
      </Text>
      <Text style={styles.text}>
        {email
          ? `Enviamos um link para ${email}. O botão do e-mail abre o aplicativo e já confirma a conta.`
          : 'Abra o botão do e-mail neste aparelho. Ele abre o aplicativo e já confirma a conta.'}
      </Text>
      <Button title="Reenviar e-mail" onPress={resend} loading={sending} style={styles.button} />
      <TouchableOpacity style={styles.linkButton} onPress={() => router.replace('/auth/login')}>
        <Text style={styles.linkText}>Ir para o login</Text>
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
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
  },
  emoji: {
    fontSize: 56,
    textAlign: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: COLORS.ink,
    textAlign: 'center',
    marginBottom: 12,
  },
  text: {
    fontSize: 16,
    lineHeight: 24,
    color: COLORS.gray,
    textAlign: 'center',
    marginBottom: 12,
  },
  button: {
    marginTop: 16,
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
