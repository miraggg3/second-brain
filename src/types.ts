// Data model. Every top-level key of AppData is stored separately on the device.

export interface Note {
  id: string;
  text: string;
  created: number;
  updated: number;
  folder?: string; // Folder.id, none = not in a folder
  order?: number;  // manual position, lower first; none = by last edit
}

export interface Folder {
  id: string;
  name: string;
  created: number;
}

export interface WorkSet {
  w: number; // weight, kg
  r: number; // reps
}

export interface Exercise {
  name: string;
  sets: WorkSet[];
}

export interface Workout {
  id: string;
  start: number;
  end: number | null; // null = workout in progress
  items: Exercise[];
}

export interface Habit {
  id: string;
  name: string;
  emoji: string;
  created: number;
  done: Record<string, true>; // "2026-11-24" -> true
  remind?: string; // "HH:MM": the bot reminds at this local time
  team?: string; // shared with friends ("Вместе"): team id on the server
}

export type MetricKind = "water" | "sleep" | "mood" | "weight";
export type DayValues = Record<string, number>; // "2026-11-24" -> value
export type Metrics = Record<MetricKind, DayValues>;

export interface Tracker {
  id: string;
  name: string;
  unit: string;
  step: number;
  values: DayValues;
}

export type ThemeId = "auto" | "light" | "dark" | "snow" | "midnight" | "telegram" | "ocean" | "forest" | "sakura" | "mint" | "neon" | "lavender" | "sunset";
export type CardStyle = "clean" | "soft" | "glass" | "outline";

export interface Settings {
  theme: ThemeId;
  style: CardStyle;
  waterGoal: number;
  lastBackup: number; // 0 = never
  joined: number; // first launch on this device
  design?: number; // design version the settings were last migrated to
  autoBackup?: boolean; // weekly backup file to the bot chat (Premium); undefined = on
  // tiles in "Тело" on the main screen, in order: "water" | "sleep" | "weight" |
  // "mood" | "t:<tracker id>"; none = all of them
  widgets?: string[];
  // interface language; none = taken from Telegram on first launch
  lang?: "ru" | "en" | "uk" | "ar";
  waterPortion?: number; // ml added by one tap, default 250
  tipsSeen?: boolean; // the "how it works" card was closed
}

export interface Premium {
  until: number;
  lifetime: boolean;
}

// day -> ids of feelings picked that day (see src/feelings.ts)
export type Feelings = Record<string, string[]>;

export interface AppData {
  notes: Note[];
  feelings: Feelings;
  folders: Folder[];
  workouts: Workout[];
  habits: Habit[];
  metrics: Metrics;
  trackers: Tracker[];
  settings: Settings;
  premium: Premium; // cached server answer, never exported
}

export type DataKey = keyof AppData;
export type UserData = Omit<AppData, "premium">;
