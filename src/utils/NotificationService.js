import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';

const MANNA_NOTIF_SYNC_KEY = '@manna_notif_sync_key';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function requestNotificationPermissions() {
  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  return finalStatus === 'granted';
}

export async function scheduleMannaNotifications(mannaData) {
  // Only replace the devotion alarms. Keep unrelated notifications such as the
  // daily 5:00 AM reminder that HomeScreen manages.
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => n?.content?.data?.type !== 'daily_manna')
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier))
  );

  const hasPermission = await requestNotificationPermissions();
  if (!hasPermission) {
    console.log("⚠️ Notifications: User denied permission.");
    return;
  }

  console.log("✅ Notifications: Permission granted. Scheduling alarms...");

  const today = new Date();

  for (let i = 0; i < 7; i++) {
    const targetDate = new Date(today);
    targetDate.setDate(today.getDate() + i);

    const year = targetDate.getFullYear();
    const month = String(targetDate.getMonth() + 1).padStart(2, '0');
    const day = String(targetDate.getDate()).padStart(2, '0');
    const dateString = `${year}-${month}-${day}`;

    const devotion = mannaData ? mannaData[dateString] : null;

    const trigger = new Date(targetDate);
    trigger.setHours(4, 30, 0, 0);

    if (trigger > new Date()) {
      const body = devotion && devotion.title
        ? `${devotion.title} - இன்றைய மன்னா (${dateString})`
        : `இன்றைய மன்னாவை வாசிக்க (${dateString})`;

      await Notifications.scheduleNotificationAsync({
        content: {
          title: "🌻 இன்றைய மன்னா",
          body,
          sound: true,
          data: { screen: 'TodaysManna', date: dateString },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: trigger,
        },
      });
    }
  }
  console.log("Scheduled 4:30 AM offline alarms for upcoming devotions.");
}

function formatDateKey(dateObj) {
  const year = dateObj.getFullYear();
  const month = String(dateObj.getMonth() + 1).padStart(2, '0');
  const day = String(dateObj.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Refreshes the 7-day Manna notifications after fresh devotion data is fetched,
 * skipping redundant reschedules when today's upcoming titles have not changed.
 */
export async function refreshMannaNotificationsIfNeeded(mannaData) {
  if (!mannaData || typeof mannaData !== 'object') return;
  try {
    const today = new Date();
    const dateKeys = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() + i);
      const k = formatDateKey(d);
      dateKeys.push(`${k}:${mannaData[k]?.title || ''}`);
    }
    const syncKey = `${formatDateKey(today)}|${Object.keys(mannaData).length}|${dateKeys.join('|')}`;
    const lastSyncKey = await AsyncStorage.getItem(MANNA_NOTIF_SYNC_KEY);
    if (lastSyncKey === syncKey) return;

    await scheduleMannaNotifications(mannaData);
    await AsyncStorage.setItem(MANNA_NOTIF_SYNC_KEY, syncKey);
  } catch (error) {
    console.warn('Could not refresh Manna notifications:', error);
  }
}
