// @ts-nocheck
// Edge Function do Supabase. Não fazer deploy daqui.
//
// Envia a fila public.push_outbox pelo Expo Push
// (https://exp.host/--/api/v2/push/send). A fila é preenchida pelo trigger
// enqueue_ranking_overtake quando os pontos da semana mudam.
//
// verify_jwt está false em supabase/config.toml. Quem chama precisa de um destes:
//   - header x-push-secret igual ao secret PUSH_WEBHOOK_SECRET (webhook do banco)
//   - Authorization: Bearer <service_role> (o webhook também pode usar este)
//   - Authorization: Bearer <jwt de um usuário logado> (o app chama depois de concluir)
//
// Secrets, configurados no projeto hospedado, nunca no repositório:
//   SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (o Supabase injeta ao servir a função)
//   PUSH_WEBHOOK_SECRET
//   EXPO_ACCESS_TOKEN (opcional; só se a segurança de push do Expo estiver ligada)
//
// O app também chama esta função depois de complete_task. Se ela não estiver
// publicada, o aviso espera o webhook. Sem token, a linha fica na fila por 3 dias.

import { applyTickets, messagesFor } from './pushDelivery.ts';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BATCH = 100;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-push-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

async function rest(url, serviceKey, method, path, body) {
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };
  if (method === 'PATCH' || method === 'DELETE') headers.Prefer = 'return=minimal';
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`${method} ${path} falhou (${response.status}): ${detail.slice(0, 300)}`);
  }
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function callerIsAllowed(request, url, serviceKey, webhookSecret) {
  const headerSecret = request.headers.get('x-push-secret');
  if (webhookSecret && headerSecret && headerSecret === webhookSecret) return true;

  const authorization = request.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return false;
  const jwt = authorization.slice('Bearer '.length).trim();
  if (!jwt) return false;
  if (jwt === serviceKey) return true;

  const userResponse = await fetch(`${url}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${jwt}`, apikey: serviceKey },
  });
  return userResponse.ok;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const webhookSecret = Deno.env.get('PUSH_WEBHOOK_SECRET') ?? '';
  const expoAccessToken = Deno.env.get('EXPO_ACCESS_TOKEN') ?? '';
  if (!url || !serviceKey) return json({ error: 'função sem credenciais do Supabase' }, 500);

  let claimedIds = [];
  try {
    if (!await callerIsAllowed(request, url, serviceKey, webhookSecret)) {
      return json({ error: 'unauthorized' }, 401);
    }

    const cutoff = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    await rest(
      url,
      serviceKey,
      'PATCH',
      `push_outbox?sent_at=is.null&created_at=lt.${encodeURIComponent(cutoff)}`,
      { sent_at: new Date().toISOString(), last_error: 'expirado' },
    );

    const rows = await rest(url, serviceKey, 'POST', 'rpc/claim_push_outbox', { p_limit: 50 });
    const pending = (rows ?? []).filter(row => UUID.test(row.id) && UUID.test(row.recipient_id));
    claimedIds = pending.map(row => row.id);
    if (pending.length === 0) return json({ sent: 0, pending: 0 });

    const recipientIds = [...new Set(pending.map(row => row.recipient_id))];
    const tokens = await rest(
      url,
      serviceKey,
      'GET',
      `push_tokens?user_id=in.(${recipientIds.join(',')})&select=user_id,expo_token`,
    );

    const { messages, missing } = messagesFor(pending, tokens ?? []);
    if (missing.length > 0) {
      await rest(
        url,
        serviceKey,
        'PATCH',
        `push_outbox?id=in.(${missing.join(',')})&sent_at=is.null`,
        { claimed_at: null },
      );
      claimedIds = claimedIds.filter(id => !missing.includes(id));
    }
    if (messages.length === 0) return json({ sent: 0, pending: pending.length, missing: missing.length });

    const tickets = [];
    for (let index = 0; index < messages.length; index += BATCH) {
      const batch = messages.slice(index, index + BATCH);
      const response = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(expoAccessToken ? { Authorization: `Bearer ${expoAccessToken}` } : {}),
        },
        body: JSON.stringify(batch.map(({ to, title, body, sound, channelId, data }) => ({
          to, title, body, sound, channelId, data,
        }))),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload || !Array.isArray(payload.data)) {
        const reason = payload?.errors?.[0]?.message || `Expo respondeu ${response.status}`;
        throw new Error(reason);
      }
      tickets.push(...payload.data);
    }

    const result = applyTickets(messages, tickets);
    const sentAt = new Date().toISOString();
    if (result.sent.length > 0) {
      await rest(
        url,
        serviceKey,
        'PATCH',
        `push_outbox?id=in.(${result.sent.join(',')})`,
        { sent_at: sentAt, last_error: null },
      );
    }
    for (const failure of result.failed) {
      await rest(
        url,
        serviceKey,
        'PATCH',
        `push_outbox?id=eq.${failure.id}`,
        { last_error: failure.error.slice(0, 300), claimed_at: null },
      );
    }
    for (const token of result.deadTokens) {
      await rest(
        url,
        serviceKey,
        'DELETE',
        `push_tokens?expo_token=eq.${encodeURIComponent(token)}`,
      );
    }

    return json({
      sent: result.sent.length,
      failed: result.failed.length,
      missing: missing.length,
    });
  } catch (error) {
    if (claimedIds.length > 0 && url && serviceKey) {
      await rest(
        url,
        serviceKey,
        'PATCH',
        `push_outbox?id=in.(${claimedIds.join(',')})&sent_at=is.null`,
        { claimed_at: null },
      ).catch(() => {});
    }
    return json({ error: error instanceof Error ? error.message : 'falha ao enviar' }, 500);
  }
});
