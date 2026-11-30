// "Вместе": a habit shared with friends.
//
// A member creates a team from one of their habits and sends the invite link
// (t.me/<bot>?startapp=join_<team id>). Friends join with their own copy of
// the habit. Each member's "done" for a day is stored here, so everyone sees
// who already did it today and everyone's streak.
//
// Free: one own team with up to 3 members. Premium owner: any number of teams
// with up to 50 members each. Joining someone else's team is always free.

export interface TogetherEnv {
  SQL: D1Database;
}

export interface Who {
  id: number;
  first_name?: string;
  last_name?: string;
  photo_url?: string;
}

const FREE_TEAMS = 1;
const FREE_MEMBERS = 3;
const PRO_MEMBERS = 50;
const STREAK_DAYS = 120;

const TEAM_RE = /^[A-Za-z0-9]{10}$/;
const HABIT_RE = /^[\w-]{1,64}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

type Reply = { status: number; body: unknown };
const ok = (body: unknown): Reply => ({ status: 200, body });
const fail = (status: number, error: string): Reply => ({ status, body: { error } });

const nameOf = (w: Who) => [w.first_name, w.last_name].filter(Boolean).join(" ").slice(0, 64) || "Telegram";
const photoOf = (w: Who) => (typeof w.photo_url === "string" && w.photo_url.startsWith("https://") ? w.photo_url.slice(0, 300) : null);
const cleanText = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function newTeamId(): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return [...bytes].map((b) => abc[b % abc.length]).join("");
}

// day before "YYYY-MM-DD"
function prevDay(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// days in a row up to `day`; today not done yet doesn't break the streak
function streakOf(days: Set<string>, day: string): number {
  let n = 0;
  let d = days.has(day) ? day : prevDay(day);
  while (days.has(d)) {
    n++;
    d = prevDay(d);
  }
  return n;
}

interface TeamRow { id: string; name: string; emoji: string; owner_id: number }
interface MemberRow { team_id: string; user_id: number; name: string; photo: string | null; habit_id: string | null }

async function memberLimit(owner: number, isPro: (id: number) => Promise<boolean>): Promise<number> {
  return (await isPro(owner)) ? PRO_MEMBERS : FREE_MEMBERS;
}

// Teams of `userId` with members, today's status and streaks.
async function listTeams(env: TogetherEnv, userId: number, day: string, isPro: (id: number) => Promise<boolean>) {
  const teams = (await env.SQL.prepare(
    "SELECT t.id, t.name, t.emoji, t.owner_id FROM teams t JOIN members m ON m.team_id = t.id WHERE m.user_id = ? ORDER BY t.created",
  ).bind(userId).all<TeamRow>()).results;
  if (!teams.length) return [];

  const ids = teams.map((t) => t.id);
  const marks = ids.map(() => "?").join(",");
  const members = (await env.SQL.prepare(
    `SELECT team_id, user_id, name, photo, habit_id FROM members WHERE team_id IN (${marks}) ORDER BY joined`,
  ).bind(...ids).all<MemberRow>()).results;
  const since = new Date(Date.now() - STREAK_DAYS * 86_400_000).toISOString().slice(0, 10);
  const checks = (await env.SQL.prepare(
    `SELECT team_id, user_id, day FROM checkins WHERE team_id IN (${marks}) AND day >= ?`,
  ).bind(...ids, since).all<{ team_id: string; user_id: number; day: string }>()).results;

  const daysOf = new Map<string, Set<string>>();
  for (const c of checks) {
    const k = `${c.team_id}:${c.user_id}`;
    if (!daysOf.has(k)) daysOf.set(k, new Set());
    daysOf.get(k)!.add(c.day);
  }

  return Promise.all(teams.map(async (t) => ({
    id: t.id,
    name: t.name,
    emoji: t.emoji,
    ownerId: t.owner_id,
    limit: await memberLimit(t.owner_id, isPro),
    members: members.filter((m) => m.team_id === t.id).map((m) => {
      const days = daysOf.get(`${t.id}:${m.user_id}`) ?? new Set<string>();
      return {
        id: m.user_id,
        name: m.name,
        photo: m.photo ?? undefined,
        me: m.user_id === userId,
        doneToday: days.has(day),
        streak: streakOf(days, day),
      };
    }),
  })));
}

async function isMember(env: TogetherEnv, team: string, user: number): Promise<boolean> {
  return !!(await env.SQL.prepare("SELECT 1 FROM members WHERE team_id = ? AND user_id = ?").bind(team, user).first());
}

export async function handleTogether(
  env: TogetherEnv, path: string, who: Who, body: Record<string, unknown>, isPro: (id: number) => Promise<boolean>,
): Promise<Reply | null> {
  const day = typeof body.day === "string" && DAY_RE.test(body.day) ? body.day : new Date().toISOString().slice(0, 10);
  const teamId = typeof body.id === "string" && TEAM_RE.test(body.id) ? body.id : null;
  const habitId = typeof body.habitId === "string" && HABIT_RE.test(body.habitId) ? body.habitId : null;

  if (path === "/api/together/list") {
    return ok({ teams: await listTeams(env, who.id, day, isPro) });
  }

  if (path === "/api/together/create") {
    const name = cleanText(body.name, 60);
    if (!name || !habitId) return fail(400, "bad team");
    const owned = await env.SQL.prepare("SELECT COUNT(*) AS n FROM teams WHERE owner_id = ?").bind(who.id).first<{ n: number }>();
    if ((owned?.n ?? 0) >= FREE_TEAMS && !(await isPro(who.id))) return fail(402, "limit");
    const id = newTeamId();
    const now = Date.now();
    await env.SQL.batch([
      env.SQL.prepare("INSERT INTO teams (id, name, emoji, owner_id, created) VALUES (?, ?, ?, ?, ?)")
        .bind(id, name, cleanText(body.emoji, 8), who.id, now),
      env.SQL.prepare("INSERT INTO members (team_id, user_id, name, photo, habit_id, joined) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, who.id, nameOf(who), photoOf(who), habitId, now),
    ]);
    return ok({ id });
  }

  if (path === "/api/together/info") {
    // what the invite is about, shown before joining
    if (!teamId) return fail(400, "bad team");
    const t = await env.SQL.prepare(
      "SELECT t.name, t.emoji, t.owner_id, (SELECT name FROM members WHERE team_id = t.id AND user_id = t.owner_id) AS owner_name, " +
      "(SELECT COUNT(*) FROM members WHERE team_id = t.id) AS n FROM teams t WHERE t.id = ?",
    ).bind(teamId).first<{ name: string; emoji: string; owner_id: number; owner_name: string | null; n: number }>();
    if (!t) return fail(404, "gone");
    return ok({ name: t.name, emoji: t.emoji, owner: t.owner_name ?? "", members: t.n, joined: await isMember(env, teamId, who.id) });
  }

  if (path === "/api/together/join") {
    if (!teamId || !habitId) return fail(400, "bad team");
    const t = await env.SQL.prepare("SELECT owner_id FROM teams WHERE id = ?").bind(teamId).first<{ owner_id: number }>();
    if (!t) return fail(404, "gone");
    if (!(await isMember(env, teamId, who.id))) {
      const n = await env.SQL.prepare("SELECT COUNT(*) AS n FROM members WHERE team_id = ?").bind(teamId).first<{ n: number }>();
      if ((n?.n ?? 0) >= (await memberLimit(t.owner_id, isPro))) return fail(402, "full");
    }
    await env.SQL.prepare(
      "INSERT INTO members (team_id, user_id, name, photo, habit_id, joined) VALUES (?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT (team_id, user_id) DO UPDATE SET habit_id = excluded.habit_id, name = excluded.name, photo = excluded.photo",
    ).bind(teamId, who.id, nameOf(who), photoOf(who), habitId, Date.now()).run();
    return ok({ ok: true });
  }

  if (path === "/api/together/checkin") {
    if (!teamId || !(await isMember(env, teamId, who.id))) return fail(404, "gone");
    const done = body.done !== false;
    await env.SQL.batch([
      done
        ? env.SQL.prepare("INSERT OR IGNORE INTO checkins (team_id, user_id, day) VALUES (?, ?, ?)").bind(teamId, who.id, day)
        : env.SQL.prepare("DELETE FROM checkins WHERE team_id = ? AND user_id = ? AND day = ?").bind(teamId, who.id, day),
      // keep the member's name and photo fresh
      env.SQL.prepare("UPDATE members SET name = ?, photo = ? WHERE team_id = ? AND user_id = ?")
        .bind(nameOf(who), photoOf(who), teamId, who.id),
    ]);
    return ok({ ok: true });
  }

  if (path === "/api/together/leave") {
    if (!teamId) return fail(400, "bad team");
    await env.SQL.batch([
      env.SQL.prepare("DELETE FROM members WHERE team_id = ? AND user_id = ?").bind(teamId, who.id),
      env.SQL.prepare("DELETE FROM checkins WHERE team_id = ? AND user_id = ?").bind(teamId, who.id),
    ]);
    const left = await env.SQL.prepare("SELECT user_id FROM members WHERE team_id = ? ORDER BY joined LIMIT 1")
      .bind(teamId).first<{ user_id: number }>();
    if (!left) {
      await env.SQL.prepare("DELETE FROM teams WHERE id = ?").bind(teamId).run();
    } else {
      // the owner left: the longest member takes over
      await env.SQL.prepare("UPDATE teams SET owner_id = ? WHERE id = ? AND owner_id = ?").bind(left.user_id, teamId, who.id).run();
    }
    return ok({ ok: true });
  }

  return null;
}

// "Done" pressed in a bot reminder for a habit that is shared: count it for the team too.
export async function checkinFromReminder(env: TogetherEnv, userId: number, habitId: string, day: string) {
  await env.SQL.prepare(
    "INSERT OR IGNORE INTO checkins (team_id, user_id, day) SELECT team_id, user_id, ? FROM members WHERE user_id = ? AND habit_id = ?",
  ).bind(day, userId, habitId).run();
}
