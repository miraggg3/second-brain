// "Вместе": habits shared with friends.
//
// Only a shared habit leaves the device: its name and emoji, who is in it and
// on which days each member marked it done. Everything else stays private.
// - Hold a habit → «Вместе с друзьями»: the server creates a team and the app
//   opens Telegram's "forward to…" dialog with the invite link
//   t.me/<bot>?startapp=join_<team id>.
// - A friend opens the link: the app asks to join and adds the habit.
// - Checking the habit tells the server; the habit row shows friends' faces
//   (a check on whoever already did it today) and their streaks.

import { signal } from "@preact/signals";
import { api, ApiError, serverOnline } from "./api";
import { data, update } from "./store";
import { confirmAsk, hapticOk, inTelegram, tg, tgUser } from "./telegram";
import { toast } from "./ui";
import { requirePremium } from "./premium";
import { dayKey, newId } from "./utils";
import { lang, t } from "./i18n";
import type { Habit } from "./types";

export interface TeamMember {
  id: number;
  name: string;
  photo?: string;
  me: boolean;
  doneToday: boolean;
  streak: number;
}

export interface Team {
  id: string;
  name: string;
  emoji: string;
  ownerId: number;
  limit: number;
  members: TeamMember[];
}

export const teams = signal<Team[]>([]);

export const teamById = (id: string | undefined) => (id ? teams.value.find((x) => x.id === id) ?? null : null);

const BOT: string = (import.meta.env.VITE_BOT_USERNAME ?? "").replace(/^@/, "");
const inviteLink = (team: string) => `https://t.me/${BOT}?startapp=join_${team}`;

const ready = () => inTelegram && serverOnline.value;

export async function refreshTeams() {
  if (!ready()) return;
  try {
    const r = await api<{ teams: Team[] }>("/api/together/list", { day: dayKey() });
    teams.value = r.teams;
  } catch (e) {
    console.warn("teams not loaded:", (e as Error).message);
  }
}

function linkHabit(habitId: string, team: string | undefined) {
  update("habits", (hs) => hs.map((h) => {
    if (h.id !== habitId) return h;
    if (team) return { ...h, team };
    const { team: _t, ...rest } = h;
    return rest;
  }));
}

function sendInvite(h: Habit, team: string) {
  const text = t("today.togetherInviteText", { habit: `${h.emoji || "✨"} ${h.name}` });
  const url = `https://t.me/share/url?url=${encodeURIComponent(inviteLink(team))}&text=${encodeURIComponent(text)}`;
  tg!.openTelegramLink(url);
}

// «Вместе с друзьями» / «Пригласить ещё»
export async function inviteFriends(h: Habit) {
  if (!ready()) return toast(t("today.togetherNeedsBot"));
  let team = h.team;
  if (!team) {
    try {
      const r = await api<{ id: string }>("/api/together/create", { name: h.name, emoji: h.emoji, habitId: h.id });
      team = r.id;
      linkHabit(h.id, team);
      // today's mark counts for the team too
      if (h.done[dayKey()]) await api("/api/together/checkin", { id: team, day: dayKey(), done: true }).catch(() => undefined);
      void refreshTeams();
    } catch (e) {
      if (e instanceof ApiError && e.message === "limit") {
        requirePremium(t("today.togetherLimit"));
        return;
      }
      return toast(t("today.togetherError"));
    }
  }
  sendInvite(h, team);
}

export async function leaveTeam(h: Habit, ask = true) {
  if (!h.team) return;
  if (ask && !(await confirmAsk(t("today.togetherLeaveConfirm", { habit: h.name })))) return;
  const team = h.team;
  linkHabit(h.id, undefined);
  teams.value = teams.value.filter((x) => x.id !== team);
  if (ready()) await api("/api/together/leave", { id: team }).catch(() => undefined);
}

// the habit was checked / unchecked for `day`
export function reportTeamDone(h: Habit, day: string, done: boolean) {
  if (!h.team || !ready()) return;
  const team = h.team;
  if (day === dayKey()) {
    // show it at once, the server confirms on the next refresh
    teams.value = teams.value.map((x) => x.id !== team ? x : {
      ...x, members: x.members.map((m) => (m.me ? { ...m, doneToday: done } : m)),
    });
  }
  api("/api/together/checkin", { id: team, day, done }).then(refreshTeams).catch(() => undefined);
}

// Opened from an invite link: ask, then add the habit and join.
export async function handleInvite() {
  const param = tg?.initDataUnsafe.start_param ?? "";
  if (!param.startsWith("join_") || !ready()) return;
  const team = param.slice(5);
  // the link stays in start_param for the whole session: handle it once
  const seen = `invite:${team}`;
  try { if (sessionStorage.getItem(seen)) return; sessionStorage.setItem(seen, "1"); } catch { /* fine */ }
  if (data.value.habits.some((h) => h.team === team)) return;

  let info: { name: string; emoji: string; owner: string; members: number; joined: boolean };
  try {
    info = await api("/api/together/info", { id: team });
  } catch {
    return toast(t("today.togetherGone"));
  }
  const habit = `${info.emoji || "✨"} ${info.name}`;
  if (!(await confirmAsk(t("today.togetherJoinConfirm", { habit, owner: info.owner || "—" })))) return;

  const h: Habit = { id: newId(), name: info.name.slice(0, 60), emoji: info.emoji || "✨", created: Date.now(), done: {}, team };
  try {
    await api("/api/together/join", { id: team, habitId: h.id });
  } catch (e) {
    return toast(e instanceof ApiError && e.message === "full" ? t("today.togetherFull") : t("today.togetherError"));
  }
  update("habits", (hs) => [...hs, h]);
  hapticOk();
  toast(t("today.togetherJoined", { habit }));
  void refreshTeams();
}

// Bot in a group chat (Premium): every evening it posts who did the habit,
// with "✅ Done" and "👥 Join" buttons. Telegram asks which group to add it to.
export async function connectChat(h: Habit) {
  if (!h.team || !ready()) return toast(t("today.togetherNeedsBot"));
  if (!requirePremium(t("today.togetherChatPro"))) return;
  try {
    await api("/api/together/chat", {
      id: h.team, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", lang: lang.value,
    });
  } catch (e) {
    if (e instanceof ApiError && e.message === "premium") return void requirePremium(t("today.togetherChatPro"));
    return toast(t("today.togetherError"));
  }
  tg!.openTelegramLink(`https://t.me/${BOT}?startgroup=team_${h.team}`);
}

// Who is in it: a short native popup.
export function showTeam(h: Habit) {
  const team = teamById(h.team);
  if (!team) return;
  const lines = team.members.map((m) =>
    `${m.doneToday ? "✅" : "⏳"} ${m.me ? t("today.togetherYou") : m.name} · 🔥 ${m.streak}`).join("\n");
  const message = `${lines}\n\n${t("today.togetherCount", { n: team.members.length, max: team.limit })}`.slice(0, 256);
  if (tg?.showPopup) {
    tg.showPopup({
      title: `${h.emoji || "✨"} ${h.name}`.slice(0, 64),
      message,
      buttons: [
        { id: "invite", type: "default", text: t("today.togetherInviteMore") },
        // only the creator can connect a group chat
        ...(team.ownerId === tgUser?.id ? [{ id: "chat", type: "default" as const, text: t("today.togetherChat") }] : []),
        { type: "close" },
      ],
    }, (id) => {
      if (id === "invite") void inviteFriends(h);
      if (id === "chat") void connectChat(h);
    });
  } else {
    toast(message);
  }
}
