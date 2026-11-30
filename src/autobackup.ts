// Premium: once a week the app sends a backup file to the user's chat with
// the bot by itself, so data survives a lost phone or a deleted Telegram.
// Runs on app start, after the server confirmed the Premium status.

import { data, isPremium, update } from "./store";
import { sendFileToChat, serverOnline } from "./api";
import { backupFileName, makeBackup } from "./backup";
import { formatDate } from "./utils";
import { t } from "./i18n";

const WEEK = 7 * 86_400_000;

export async function autoBackupIfDue() {
  const s = data.value.settings;
  if (!isPremium.value || !serverOnline.value || s.autoBackup === false) return;
  if (Date.now() - (s.lastBackup || 0) < WEEK) return;
  try {
    const blob = new Blob([JSON.stringify(makeBackup(data.value))], { type: "application/json" });
    await sendFileToChat(blob, backupFileName(), t("data.autoBackupCaption", { date: formatDate(Date.now()) }));
    update("settings", (x) => ({ ...x, lastBackup: Date.now() }));
  } catch (e) {
    console.warn("auto backup failed:", (e as Error).message);
  }
}
