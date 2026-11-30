// Weekly review by AI (Premium). Only totals leave the device: this week
// compared with last week. Notes and day-by-day values stay here.

import { signal } from "@preact/signals";
import { api, ApiError, serverOnline } from "./api";
import { data } from "./store";
import { finishedWorkouts, habitStreak, setVolume } from "./domain";
import { dayKey, daysAgo } from "./utils";
import { lang } from "./i18n";
import { inTelegram } from "./telegram";
import type { DayValues } from "./types";

export const review = signal<{ text: string; day: string } | null>(null);
export const reviewLoading = signal(false);

const week = (from: number) => Array.from({ length: 7 }, (_, i) => dayKey(daysAgo(from + i)));
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

function avg(map: DayValues, days: string[]): number | null {
  const v = days.map((d) => map[d]).filter((x): x is number => x != null);
  return v.length ? round(v.reduce((a, b) => a + b, 0) / v.length) : null;
}

const sum = (map: DayValues, days: string[]) => round(days.reduce((a, d) => a + (map[d] ?? 0), 0));

export function weekSummary() {
  const d = data.value;
  const now = week(0);
  const before = week(7);
  const ws = finishedWorkouts(d.workouts);
  const workoutsIn = (days: string[]) => ws.filter((w) => days.includes(dayKey(w.start)));
  const volume = (days: string[]) => Math.round(workoutsIn(days).reduce((a, w) => a + w.items.reduce((b, it) => b + setVolume(it.sets), 0), 0));
  const weights = [...before].reverse().concat([...now].reverse()).map((k) => d.metrics.weight[k]).filter((x): x is number => x != null);

  return {
    habits: d.habits.map((h) => ({
      name: h.name,
      thisWeek: now.filter((k) => h.done[k]).length,
      lastWeek: before.filter((k) => h.done[k]).length,
      streak: habitStreak(h),
    })),
    waterLitersAvg: { thisWeek: avg(d.metrics.water, now) && round(avg(d.metrics.water, now)! / 1000, 2), lastWeek: avg(d.metrics.water, before) && round(avg(d.metrics.water, before)! / 1000, 2), goal: round((d.settings.waterGoal || 2000) / 1000, 2) },
    sleepHoursAvg: { thisWeek: avg(d.metrics.sleep, now), lastWeek: avg(d.metrics.sleep, before) },
    moodAvg1to5: { thisWeek: avg(d.metrics.mood, now), lastWeek: avg(d.metrics.mood, before) },
    weightKg: weights.length ? { first: weights[0], last: weights[weights.length - 1] } : null,
    workouts: {
      thisWeek: workoutsIn(now).length, lastWeek: workoutsIn(before).length,
      volumeKgThisWeek: volume(now), volumeKgLastWeek: volume(before),
    },
    trackers: d.trackers.map((tr) => ({ name: tr.name, unit: tr.unit, thisWeek: sum(tr.values, now), lastWeek: sum(tr.values, before) })),
  };
}

// true if there is anything to talk about
export function hasWeekData(): boolean {
  const s = weekSummary();
  return s.habits.some((h) => h.thisWeek || h.lastWeek) || s.workouts.thisWeek + s.workouts.lastWeek > 0 ||
    s.sleepHoursAvg.thisWeek != null || s.waterLitersAvg.thisWeek != null || s.moodAvg1to5.thisWeek != null ||
    s.trackers.some((x) => x.thisWeek || x.lastWeek) || !!s.weightKg;
}

export async function loadReview(): Promise<"ok" | "premium" | "offline" | "error"> {
  if (!inTelegram || !serverOnline.value) return "offline";
  reviewLoading.value = true;
  try {
    const day = dayKey();
    const r = await api<{ text: string }>("/api/review", { day, lang: lang.value, summary: weekSummary() });
    review.value = { text: r.text, day };
    return "ok";
  } catch (e) {
    if (e instanceof ApiError && e.status === 402) return "premium";
    return "error";
  } finally {
    reviewLoading.value = false;
  }
}
