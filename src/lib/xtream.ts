import { isTauri } from "@tauri-apps/api/core";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { downloadNative, readWithProgress, type OnProgress } from "./download";

export interface XtreamCredentials {
  server: string;
  username: string;
  password: string;
}

export interface AccountInfo {
  status: string;
  /** null = pas d'expiration */
  expiresAt: Date | null;
}

export type Section = "live" | "vod" | "series";

/** Ramène ce que l'utilisateur a saisi à la racine du serveur. */
export function normalizeServer(input: string): string {
  let value = input.trim();
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
  const url = new URL(value);
  const path = url.pathname
    .replace(/\/(get|player_api|xmltv)\.php$/i, "")
    .replace(/\/+$/, "");
  return url.origin + path;
}

/** Extrait les identifiants d'un lien complet (get.php?username=…&password=…). */
export function parsePlaylistUrl(input: string): XtreamCredentials | null {
  try {
    const url = new URL(input.trim());
    const username = url.searchParams.get("username");
    const password = url.searchParams.get("password");
    if (!username || !password) return null;
    return { server: normalizeServer(input), username, password };
  } catch {
    return null;
  }
}

export function apiUrl(creds: XtreamCredentials, action?: string): string {
  const params = new URLSearchParams({
    username: creds.username,
    password: creds.password,
  });
  if (action) params.set("action", action);
  return `${normalizeServer(creds.server)}/player_api.php?${params}`;
}

const sessions = new Map<string, Promise<string>>();

/** Version web : le backend garde les codes et nous rend un identifiant de session. */
function session(creds: XtreamCredentials): Promise<string> {
  const key = apiUrl(creds);
  let id = sessions.get(key);
  if (!id) {
    id = fetch("/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...creds, server: normalizeServer(creds.server) }),
    }).then(async (response) => {
      if (!response.ok) throw new Error("backend");
      return ((await response.json()) as { id: string }).id;
    });
    id.catch(() => sessions.delete(key));
    sessions.set(key, id);
  }
  return id;
}

type Params = Record<string, string>;

async function send(
  creds: XtreamCredentials,
  params: Params,
  signal: AbortSignal,
  onProgress?: OnProgress,
): Promise<Response> {
  if (isTauri()) {
    // Bureau : la requête part de Rust, sans blocage CORS ni backend.
    const query = new URLSearchParams(params).toString();
    const url = apiUrl(creds) + (query ? `&${query}` : "");
    return onProgress ? downloadNative(url, onProgress) : tauriFetch(url, { signal, headers: { Origin: "" } });
  }
  const call = async () =>
    fetch(`/api/sessions/${await session(creds)}/api?${new URLSearchParams(params)}`, { signal });
  const response = await call();
  if (response.status !== 410) return response;
  sessions.delete(apiUrl(creds)); // le backend a redémarré
  return call();
}

export async function request(
  creds: XtreamCredentials,
  params: Params = {},
  onProgress?: OnProgress,
): Promise<unknown> {
  // Les catalogues complets peuvent peser des dizaines de Mo.
  const signal = AbortSignal.timeout(params.action ? 180_000 : 15_000);
  let response: Response;
  try {
    response = await send(creds, params, signal, onProgress);
    if (onProgress && !isTauri()) response = await readWithProgress(response, onProgress);
  } catch {
    throw new Error("Serveur injoignable. Vérifiez l'adresse et votre connexion.");
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error("Accès refusé par le serveur. Vérifiez vos identifiants.");
  }
  if (response.status === 502) throw new Error("Serveur IPTV ou backend VegaTV injoignable.");
  if (!response.ok) throw new Error(`Le serveur a répondu avec l'erreur ${response.status}.`);
  try {
    return await response.json();
  } catch {
    throw new Error("Réponse illisible : cette adresse ne semble pas être un serveur Xtream.");
  }
}

export type StreamKind = "live" | "movie" | "series";

export async function streamUrl(creds: XtreamCredentials, kind: StreamKind, id: number, ext: string): Promise<string> {
  const file = `${id}.${ext}`;
  if (isTauri()) {
    const auth = `${encodeURIComponent(creds.username)}/${encodeURIComponent(creds.password)}`;
    return `${normalizeServer(creds.server)}/${kind}/${auth}/${file}`;
  }
  // Vérifie que la session existe encore avant de donner l'adresse au lecteur.
  await request(creds);
  return `/api/sessions/${await session(creds)}/stream/${kind}/${file}`;
}

export function parseAccount(data: unknown): AccountInfo {
  const info = (data as { user_info?: Record<string, unknown> } | null)?.user_info;
  if (!info || Number(info.auth) !== 1) {
    throw new Error("Identifiant ou mot de passe incorrect.");
  }
  const status = String(info.status ?? "Active");
  if (status.toLowerCase() !== "active") {
    throw new Error(`Ce compte n'est pas actif (statut : ${status}).`);
  }
  const exp = Number(info.exp_date);
  return { status, expiresAt: exp > 0 ? new Date(exp * 1000) : null };
}

export async function authenticate(creds: XtreamCredentials): Promise<AccountInfo> {
  return parseAccount(await request(creds));
}
