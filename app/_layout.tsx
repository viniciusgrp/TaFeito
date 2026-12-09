import React, { useEffect } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, AppState } from 'react-native';
import { Slot, useRouter, useSegments } from 'expo-router';
import { isSupabaseConfigured } from '../lib/supabase';
import { syncNotifications } from '../lib/notifications';
import { COLORS } from '../lib/constants';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, useAuth } from '../contexts/AuthContext';

function RootNavigator() {
  const { session, loading, hasSpace } = useAuth();
  const router = useRouter();
  const segments = useSegments();

  useEffect(() => {
    // P1-3: Only navigate when we have definitive state
    if (loading || hasSpace === 'checking') return;

    if (!isSupabaseConfigured()) {
      return;
    }

    const inAuthGroup = segments?.[0] === 'auth';
    const inOnboarding = segments?.[0] === 'onboarding';
    const onEmailScreen = segments.join('/').startsWith('auth/confirm');

    if (session && !session.user.email_confirmed_at) {
      if (!onEmailScreen) {
        router.replace({ pathname: '/auth/confirmar', params: { email: session.user.email ?? '' } });
      }
      return;
    }

    if (!session && !inAuthGroup) {
      router.replace('/auth/login');
    } else if (session && hasSpace === false && !inOnboarding) {
      router.replace('/onboarding');
    } else if (session && hasSpace === true && (inAuthGroup || inOnboarding)) {
      // P1-3: Only navigate to tabs when hasSpace is TRUE (not 'checking')
      router.replace('/(tabs)');
    }
  }, [session, hasSpace, segments, loading]);

  useEffect(() => {
    if (!session || hasSpace !== true || !isSupabaseConfigured()) return;
    syncNotifications();
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active') syncNotifications();
    });
    return () => subscription.remove();
  }, [session, hasSpace]);

  if (!isSupabaseConfigured()) {
    return (
      <View style={styles.setupContainer}>
        <StatusBar style="dark" />
        <Text style={styles.setupTitle}>⚙️ Configuração necessária</Text>
        <Text style={styles.setupText}>
          Para usar o Tá Feito, você precisa configurar o Supabase.
        </Text>
        <Text style={styles.setupText}>
          1. Crie um projeto no Supabase{'\n'}
          2. Execute as migrations em supabase/migrations{'\n'}
          3. Configure as variáveis de ambiente no arquivo .env
        </Text>
        <Text style={styles.setupSubtext}>
          Veja o README.md para instruções detalhadas.
        </Text>
      </View>
    );
  }

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <StatusBar style="dark" />
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  return (
    <>
      <StatusBar style="dark" />
      <Slot />
    </>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <RootNavigator />
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: COLORS.background,
  },
  setupContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: COLORS.background,
    padding: 24,
  },
  setupTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: COLORS.ink,
    marginBottom: 16,
    textAlign: 'center',
  },
  setupText: {
    fontSize: 16,
    color: COLORS.ink,
    marginBottom: 16,
    textAlign: 'center',
    lineHeight: 24,
  },
  setupSubtext: {
    fontSize: 14,
    color: COLORS.gray,
    textAlign: 'center',
    marginTop: 8,
  },
});
