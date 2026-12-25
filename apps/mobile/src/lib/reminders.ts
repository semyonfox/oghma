import { Alert, Linking } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import type { z } from "zod";
import { origin } from "./api";
import { plannedReminders, type reminderListSchema } from "./reminder-state";

type ReminderList = z.infer<typeof reminderListSchema>;

const askedKey = `oghma.reminders.asked.${new URL(origin).hostname}`;
const channelId = "deadlines";
let account: string | null = null;
let latest: ReminderList | null = null;
let queue: Promise<unknown> = Promise.resolve();

// replacing the whole set takes several native calls, so two runs must never overlap
function run(operation: () => Promise<void>) {
  queue = queue.then(operation).catch((error) => console.warn("reminders failed", error));
}

async function ask() {
  await AsyncStorage.setItem(askedKey, "1");
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      "Remind you before work is due?",
      "48 and 3 hours before, if Canvas shows nothing handed in.",
      [
        { text: "Not now", style: "cancel", onPress: () => resolve(false) },
        { text: "Remind me", onPress: () => resolve(true) },
      ],
      { onDismiss: () => resolve(false) },
    );
  });
}

async function schedule() {
  const list = latest;
  if (!list || list.ownerId !== account) return;
  const planned = plannedReminders(list.items, Date.now());
  // Android shows its own permission prompt once this channel exists
  await Notifications.setNotificationChannelAsync(channelId, {
    name: "Deadlines",
    importance: Notifications.AndroidImportance.HIGH,
  });
  const { granted } = await Notifications.getPermissionsAsync();
  if (!granted) {
    if (!planned.length || (await AsyncStorage.getItem(askedKey))) return;
    if (!(await ask()) || !(await Notifications.requestPermissionsAsync()).granted) return;
  }
  await Notifications.cancelAllScheduledNotificationsAsync();
  for (const { id, at, title, body } of planned) {
    if (account !== list.ownerId) return;
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { title, body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId },
    });
  }
}

export function setReminderAccount(ownerId: string | null) {
  account = ownerId;
  if (ownerId) return;
  latest = null;
  run(async () => {
    await Notifications.cancelAllScheduledNotificationsAsync();
    await Notifications.dismissAllNotificationsAsync();
  });
}

export function setReminders(list: ReminderList) {
  latest = list;
  run(schedule);
}

export function openReminderSettings() {
  run(async () => {
    await AsyncStorage.setItem(askedKey, "1");
    const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
    if (granted || !canAskAgain) return Linking.openSettings();
    if ((await Notifications.requestPermissionsAsync()).granted) await schedule();
  });
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});
