import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { sessionUserId, supabase } from './supabase';
import { planTaskReminders, type ReminderPrefs, type ReminderTask } from './reminderPlan';

const REMINDER_CHANNEL = 'lembretes';
const RANKING_CHANNEL = 'ranking';

let askedPermission = false;
let askedExactAlarm = false;
let handlerReady = false;
let currentToken: string | null = null;
let running = false;
let queued = false;

function readProjectId(): string | null {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: unknown } } | undefined;
  const fromExtra = extra?.eas?.projectId;
  const fromEas = Constants.easConfig?.projectId;
  if (typeof fromExtra === 'string' && fromExtra.trim()) return fromExtra.trim();
  if (typeof fromEas === 'string' && fromEas.trim()) return fromEas.trim();
  return null;
}

function ensureHandler() {
  if (handlerReady) return;
  handlerReady = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

async function ensureAndroidChannels() {
  if (Platform.OS !== 'android') return;
  const channel = {
    importance: Notifications.AndroidImportance.HIGH,
    sound: 'default',
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#E25B45',
  };
  await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL, {
    ...channel,
    name: 'Lembretes',
  });
  await Notifications.setNotificationChannelAsync(RANKING_CHANNEL, {
    ...channel,
    name: 'Ranking',
  });
}

/** Channel first, then the permission prompt. Android 13+ hides the prompt if the channel does not exist yet. */
async function ensurePermission(): Promise<boolean> {
  ensureHandler();
  await ensureAndroidChannels();

  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain || askedPermission) return false;
  askedPermission = true;
  const asked = await Notifications.requestPermissionsAsync();
  return asked.granted;
}

async function requestExactAlarms() {
  if (Platform.OS !== 'android' || askedExactAlarm) return;
  askedExactAlarm = true;
  try {
    const exact = await Notifications.getExactAlarmPermissionsAsync();
    if (!exact.granted && exact.canAskAgain) {
      await Notifications.requestExactAlarmPermissionsAsync();
    }
  } catch {
    // Scheduling still works. Without this permission Android delivers approximately.
  }
}

async function registerPushToken(userId: string) {
  const projectId = readProjectId();
  if (!projectId) return;
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return;
  try {
    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    if (!token.data) return;
    currentToken = token.data;
    await supabase.from('push_tokens').upsert(
      {
        user_id: userId,
        expo_token: token.data,
        platform: Platform.OS,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,expo_token' },
    );
  } catch {
    // Missing FCM/APNs credentials or offline. Local reminders do not depend on this.
  }
}

async function scheduleReminders(userId: string, granted: boolean) {
  if (!granted) {
    await Notifications.cancelAllScheduledNotificationsAsync();
    return;
  }

  const [{ data: profile }, { data: member }] = await Promise.all([
    supabase
      .from('profiles')
      .select('reminder_enabled, nudge_when_late, reminder_tone')
      .eq('id', userId)
      .maybeSingle(),
    supabase
      .from('space_members')
      .select('space_id')
      .eq('user_id', userId)
      .order('joined_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const prefs: ReminderPrefs = {
    reminder_enabled: profile?.reminder_enabled ?? true,
    nudge_when_late: profile?.nudge_when_late ?? true,
    reminder_tone: profile?.reminder_tone === 'firme' ? 'firme' : 'leve',
  };

  await Notifications.cancelAllScheduledNotificationsAsync();
  if (!member) return;

  const { data: tasks } = await supabase
    .from('tasks')
    .select('id, space_id, title, parent_task_id, recurrence, status, due_date, assigned_to, anyone_can_complete, reminder_enabled')
    .eq('space_id', member.space_id)
    .eq('status', 'pending');

  const plan = planTaskReminders((tasks ?? []) as ReminderTask[], userId, prefs);
  for (const item of plan) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: item.title,
        body: item.body,
        sound: 'default',
        data: { kind: item.kind, taskId: item.taskId },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: item.when,
        channelId: REMINDER_CHANNEL,
      },
    });
  }
}

/** Asks the Edge Function to send queued overtake pushes. Quiet when the function is not deployed. */
export async function flushOvertakePushes() {
  try {
    await supabase.functions.invoke('notify-overtake', { body: {} });
  } catch {
    // The database webhook is the path that does not depend on this device staying open.
  }
}

async function doSync() {
  const flush = flushOvertakePushes();
  try {
    await scheduleLocalReminders();
  } finally {
    await flush;
  }
}

async function scheduleLocalReminders() {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return;

  const userId = await sessionUserId();
  if (!userId) return;

  const granted = await ensurePermission();
  if (granted) {
    await requestExactAlarms();
    await registerPushToken(userId);
  }
  await scheduleReminders(userId, granted);
}

/** Reschedule this device's reminders and try to flush ranking pushes. Safe to call often. */
export function syncNotifications() {
  if (running) {
    queued = true;
    return;
  }
  running = true;
  doSync()
    .catch(() => {
      // A failed refresh leaves the previous schedule in place until the next successful one.
    })
    .finally(() => {
      running = false;
      if (queued) {
        queued = false;
        syncNotifications();
      }
    });
}

/** Drops this device's token and its scheduled reminders. Call before sign-out, while the session still exists. */
export async function clearNotificationsOnLogout() {
  try {
    const userId = await sessionUserId();
    if (userId && currentToken) {
      await supabase.from('push_tokens').delete().eq('user_id', userId).eq('expo_token', currentToken);
    }
  } catch {
    // Signing out still proceeds. A leftover token is removed when Expo reports DeviceNotRegistered.
  }
  currentToken = null;
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return;
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    // Nothing scheduled is a fine end state.
  }
}
