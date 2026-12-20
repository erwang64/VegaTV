import type { XtreamCredentials } from "./xtream";

export interface Profile {
  id: string;
  name: string;
  color: string;
  /** Pays mis en avant ; "" pour tous, absent tant qu'il n'a pas été demandé. */
  country?: string;
  /** Clés « section:id », les plus récentes d'abord. */
  favorites?: string[];
}

/** Un compte Xtream et les profils qui l'utilisent. */
export interface Playlist {
  id: string;
  name: string;
  xtream: XtreamCredentials;
  profiles: Profile[];
}

export interface Library {
  playlists: Playlist[];
  activeId: string;
}

export const AVATAR_COLORS = ["#0cc0df", "#0056cc", "#7c3aed", "#db2777", "#ea580c", "#16a34a"];

const KEY = "vegatv.library";
/** Ancien format : chaque profil portait ses propres codes. */
const OLD_KEY = "vegatv.profiles";

export function migrate(old: (Profile & { xtream?: XtreamCredentials })[]): Library {
  const playlists = new Map<string, Playlist>();
  const orphans: Profile[] = [];
  for (const { xtream, ...profile } of old) {
    if (!xtream) {
      orphans.push(profile);
      continue;
    }
    const key = JSON.stringify([xtream.server, xtream.username, xtream.password]);
    const playlist = playlists.get(key) ?? {
      id: profile.id,
      name: playlists.size ? `Ma playlist ${playlists.size + 1}` : "Ma playlist",
      xtream,
      profiles: [],
    };
    playlist.profiles.push(profile);
    playlists.set(key, playlist);
  }
  const list = [...playlists.values()];
  list[0]?.profiles.push(...orphans);
  return { playlists: list, activeId: list[0]?.id ?? "" };
}

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

export function loadLibrary(): Library {
  const library = read(KEY) as Library | null;
  if (library && Array.isArray(library.playlists)) return library;
  const old = read(OLD_KEY);
  return migrate(Array.isArray(old) ? old : []);
}

export function saveLibrary(library: Library): void {
  localStorage.setItem(KEY, JSON.stringify(library));
  localStorage.removeItem(OLD_KEY); // il contient des mots de passe en double
}
