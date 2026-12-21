import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Playback } from "../components/DetailModal";
import type { XtreamCredentials } from "./xtream";

/** Un film ou une série en cours : pour une série, le dernier épisode regardé. */
export interface HistoryEntry {
  playback: Playback;
  /** Secondes. */
  position: number;
  duration: number;
  updatedAt: number;
}

const MAX_ENTRIES = 100;
/** En deçà, rien ne vaut la peine d'être repris. */
const MIN_POSITION = 15;
/** Il reste moins que cela : le film est considéré comme terminé. */
const END_MARGIN = 0.05;

/** Une entrée par film ou par série, quel que soit l'épisode. */
export const entryKey = (playback: Pick<Playback, "item">) => `${playback.item.section}:${playback.item.id}`;

/** Position à laquelle reprendre cette lecture, 0 pour le début. */
export function resumePosition(entries: HistoryEntry[], playback: Playback): number {
  const entry = entries.find((e) => entryKey(e.playback) === entryKey(playback));
  return entry && entry.playback.id === playback.id ? entry.position : 0;
}

export const progress = (entry: HistoryEntry) => (entry.duration > 0 ? Math.min(1, entry.position / entry.duration) : 0);

/** Enregistre où l'on en est. Les contenus terminés sortent de la liste. */
export function record(entries: HistoryEntry[], playback: Playback, position: number, duration: number, now = Date.now()): HistoryEntry[] {
  const key = entryKey(playback);
  const others = entries.filter((e) => entryKey(e.playback) !== key);
  const finished = Number.isFinite(duration) && duration > 0 && position >= duration * (1 - END_MARGIN);
  if (finished) return others;
  if (position < MIN_POSITION) {
    // Revenir au début d'un contenu déjà entamé ne l'efface pas.
    const kept = entries.find((e) => entryKey(e.playback) === key);
    return kept ? entries : others;
  }
  const entry = { playback, position, duration: Number.isFinite(duration) ? duration : 0, updatedAt: now };
  return [entry, ...others].slice(0, MAX_ENTRIES);
}

export const forget = (entries: HistoryEntry[], key: string) => entries.filter((e) => entryKey(e.playback) !== key);

// Un fichier par profil d'une playlist. Un en-tête n'accepte que l'ASCII, d'où l'encodage.
const storageKey = (creds: XtreamCredentials, profileId: string) =>
  encodeURIComponent(`${creds.server}|${creds.username}|${profileId}`);

/** Historique du profil : fichier sur le bureau, stockage local dans le navigateur. */
export async function loadHistory(creds: XtreamCredentials, profileId: string): Promise<HistoryEntry[]> {
  try {
    const key = storageKey(creds, profileId);
    const text = isTauri() ? await invoke<string>("read_history", { key }) : localStorage.getItem(`vegatv.history.${key}`);
    const data = JSON.parse(text || "[]") as unknown;
    return Array.isArray(data) ? (data as HistoryEntry[]).filter((e) => e?.playback?.item) : [];
  } catch {
    return [];
  }
}

export async function saveHistory(creds: XtreamCredentials, profileId: string, entries: HistoryEntry[]): Promise<void> {
  try {
    const key = storageKey(creds, profileId);
    const data = JSON.stringify(entries);
    if (isTauri()) await invoke("write_history", { key, data });
    else localStorage.setItem(`vegatv.history.${key}`, data);
  } catch (error) {
    console.error("Historique non enregistré", error);
  }
}
