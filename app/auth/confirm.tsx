import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import type { EmailOtpType } from '@supabase/supabase-js';
import { supabase } from '../../lib/supabase';
import { COLORS } from '../../lib/constants';
import Button from '../../components/Button';

const OTP_TYPES: EmailOtpType[] = ['signup', 'invite', 'magiclink', 'recovery', 'email', 'email_change'];

function asOtpType(value: string | null | undefined): EmailOtpType {
  if (value && OTP_TYPES.includes(value as EmailOtpType)) return value as EmailOtpType;
  return 'signup';
}

export default function ConfirmAccountScreen() {
  const params = useLocalSearchParams<{ token_hash?: string; type?: string }>();
  const [message, setMessage] = useState('Confirmando sua conta...');
  const [failed, setFailed] = useState(false);
  const router = useRouter();

  useEffect(() => {
    let active = true;

    const confirm = async () => {
      setFailed(false);
      setMessage('Confirmando sua conta...');
      let tokenHash = typeof params.token_hash === 'string' ? params.token_hash : '';
      let type = typeof params.type === 'string' ? params.type : '';
      const initialUrl = await Linking.getInitialURL();

      if (initialUrl) {
        const parsed = Linking.parse(initialUrl);
        const query = parsed.queryParams ?? {};
        if (!tokenHash && typeof query.token_hash === 'string') tokenHash = query.token_hash;
        if (!type && typeof query.type === 'string') type = query.type;

        const hash = initialUrl.split('#')[1];
        if (hash) {
          const hashParams = new URLSearchParams(hash);
          const accessToken = hashParams.get('access_token');
          const refreshToken = hashParams.get('refresh_token');
          if (accessToken && refreshToken) {
            const { error } = await supabase.auth.setSession({
              access_token: accessToken,
              refresh_token: refreshToken,
            });
            if (!active) return;
            if (error) {
              setFailed(true);
              setMessage('Não foi possível confirmar a conta. Peça um novo e-mail.');
              return;
            }
            setMessage('Conta confirmada. Você já pode usar o Tá Feito.');
            return;
          }
        }
      }

      if (!tokenHash) {
        if (!active) return;
        setFailed(true);
        setMessage('Abra o botão do e-mail para confirmar a conta neste aparelho.');
        return;
      }

      const { error } = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: asOtpType(type),
      });
      if (!active) return;
      if (error) {
        setFailed(true);
        setMessage('Esse link expirou ou já foi usado. Envie um novo e-mail de confirmação.');
        return;
      }
      setMessage('Conta confirmada. Você já pode usar o Tá Feito.');
    };

    confirm();
    return () => {
      active = false;
    };
  }, [params.token_hash, params.type]);

  return (
    <View style={styles.container}>
      {failed ? null : <ActivityIndicator size="large" color={COLORS.primary} />}
      <Text style={styles.title}>Confirme seu e-mail</Text>
      <Text style={styles.text}>{message}</Text>
      {failed ? (
        <Button title="Pedir outro e-mail" onPress={() => router.replace('/auth/confirmar')} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
    justifyContent: 'center',
    padding: 24,
    gap: 16,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: COLORS.ink,
    textAlign: 'center',
  },
  text: {
    fontSize: 16,
    lineHeight: 24,
    color: COLORS.gray,
    textAlign: 'center',
  },
});
