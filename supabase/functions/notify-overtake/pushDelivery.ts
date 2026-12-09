export type OutboxRow = {
  id: string;
  recipient_id: string;
  title: string;
  body: string;
};

export type DeviceToken = {
  user_id: string;
  expo_token: string;
};

export type ExpoMessage = {
  rowId: string;
  to: string;
  title: string;
  body: string;
  sound: 'default';
  channelId: 'ranking';
  data: { kind: 'overtake'; outboxId: string };
};

export type ExpoTicket = {
  status?: string;
  message?: string;
  details?: { error?: string };
};

export function messagesFor(rows: readonly OutboxRow[], tokens: readonly DeviceToken[]) {
  const byUser = new Map<string, string[]>();
  for (const token of tokens) {
    if (!token.expo_token) continue;
    const list = byUser.get(token.user_id) ?? [];
    list.push(token.expo_token);
    byUser.set(token.user_id, list);
  }

  const messages: ExpoMessage[] = [];
  const missing: string[] = [];
  for (const row of rows) {
    const deviceTokens = byUser.get(row.recipient_id) ?? [];
    if (deviceTokens.length === 0) {
      missing.push(row.id);
      continue;
    }
    for (const to of deviceTokens) {
      messages.push({
        rowId: row.id,
        to,
        title: row.title,
        body: row.body,
        sound: 'default',
        channelId: 'ranking',
        data: { kind: 'overtake', outboxId: row.id },
      });
    }
  }

  return { messages, missing };
}

/**
 * One Expo ticket per message, in the same order. A row is sent when any of
 * its devices accepts it. A DeviceNotRegistered token is dropped. Rows with
 * no token are not listed here; the caller leaves them unsent until they expire.
 */
export function applyTickets(messages: readonly { rowId: string; to: string }[], tickets: readonly ExpoTicket[]) {
  const sent = new Set<string>();
  const errors = new Map<string, string>();
  const deadTokens: string[] = [];

  messages.forEach((message, index) => {
    const ticket = tickets[index];
    if (ticket?.status === 'ok') {
      sent.add(message.rowId);
      errors.delete(message.rowId);
      return;
    }
    if (ticket?.details?.error === 'DeviceNotRegistered') deadTokens.push(message.to);
    if (!sent.has(message.rowId)) {
      errors.set(message.rowId, ticket?.message || ticket?.details?.error || 'erro ao enviar');
    }
  });

  return {
    sent: [...sent],
    failed: [...errors.entries()]
      .filter(([id]) => !sent.has(id))
      .map(([id, error]) => ({ id, error })),
    deadTokens,
  };
}
