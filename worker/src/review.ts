// Weekly review for Premium, written by Cloudflare Workers AI.
//
// The app sends only this week's totals compared with last week (habits
// done x/7 and streaks, water, sleep, weight, mood, workouts, own trackers).
// Notes never leave the device. One review per user per day: the text is
// kept in KV until the end of the day, so asking again costs nothing.

import type { Lang } from "./texts";

export interface ReviewEnv {
  AI: Ai;
  DB: KVNamespace;
}

const MODEL = "@cf/meta/llama-3.1-8b-instruct";
const MAX_INPUT = 4000; // characters of the summary JSON
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const LANGUAGE: Record<Lang, string> = { ru: "Russian", en: "English", uk: "Ukrainian", ar: "Arabic" };

function prompt(lang: Lang): string {
  return [
    `You are a warm, practical personal coach inside a habit and fitness tracker. Answer in ${LANGUAGE[lang]}.`,
    "You get the user's totals for the last 7 days and the 7 days before (JSON).",
    "Write a short weekly review, at most 110 words, plain text, no markdown headings:",
    "1) what went well (with numbers), 2) what slipped compared with last week,",
    "3) one concrete, small tip for next week.",
    "Use only the given data; if a section has no data, skip it. Be encouraging, not preachy.",
    "No medical advice, no diagnoses, no diets.",
  ].join(" ");
}

export async function weeklyReview(
  env: ReviewEnv, userId: number, lang: Lang, body: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  const day = typeof body.day === "string" && DAY_RE.test(body.day) ? body.day : new Date().toISOString().slice(0, 10);
  const key = `review:${userId}:${day}:${lang}`;
  const cached = await env.DB.get(key);
  if (cached) return { status: 200, body: { text: cached, cached: true } };

  const summary = JSON.stringify(body.summary ?? {});
  if (summary.length < 10) return { status: 400, body: { error: "empty" } };
  if (summary.length > MAX_INPUT) return { status: 413, body: { error: "too big" } };

  const out = await env.AI.run(MODEL, {
    messages: [
      { role: "system", content: prompt(lang) },
      { role: "user", content: summary },
    ],
    max_tokens: 400,
    temperature: 0.6,
  }) as { response?: string };
  const text = (out.response ?? "").trim().slice(0, 2000);
  if (!text) return { status: 502, body: { error: "no answer" } };
  // until the end of the day (at least a minute, KV's minimum)
  await env.DB.put(key, text, { expirationTtl: 26 * 3600 });
  return { status: 200, body: { text } };
}
