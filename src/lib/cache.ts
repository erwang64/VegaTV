import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Catalog } from "./catalog";
import { isAndroid } from "./platform";
import type { Section, XtreamCredentials } from "./xtream";

/** Playlist gardée sur l'appareil : fichiers sur le bureau, IndexedDB dans le navigateur et sur Android. */
export interface CachedCatalogs {
  catalogs: Record<Section, Catalog>;
  updatedAt: number;
}

const STORE = "catalogs";
const key = (creds: XtreamCredentials) => `${creds.server}|${creds.username}`;
// Un en-tête n'accepte que l'ASCII.
const fileKey = (creds: XtreamCredentials) => encodeURIComponent(key(creds));
// Android ne transmet pas de binaire de la webview à Rust : Tauri changerait la playlist
// en tableau JSON de nombres, des centaines de Mo, et l'application serait tuée faute de mémoire.
// Elle reste donc dans la webview, sans passer par Rust.
const useFiles = () => isTauri() && !isAndroid;

function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("vegatv", 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
      transaction.addEventListener("complete", () => db.close());
      transaction.addEventListener("abort", () => db.close());
    };
  });
}

// Une erreur de cache (disque plein, navigation privée) ne doit rien bloquer : on retéléchargera.
export async function readCache(creds: XtreamCredentials): Promise<CachedCatalogs | undefined> {
  try {
    if (!useFiles()) return await run("readonly", (s) => s.get(key(creds)));
    const bytes = await invoke<ArrayBuffer>("read_cache", { key: fileKey(creds) });
    return bytes.byteLength ? ((await new Response(bytes).json()) as CachedCatalogs) : undefined;
  } catch {
    return undefined;
  }
}

export async function writeCache(creds: XtreamCredentials, value: CachedCatalogs): Promise<void> {
  try {
    if (useFiles()) {
      const bytes = new TextEncoder().encode(JSON.stringify(value));
      await invoke("write_cache", bytes, { headers: { key: fileKey(creds) } });
    } else {
      // Demande au navigateur de ne pas effacer la playlist quand il manque de place.
      void navigator.storage?.persist?.();
      await run("readwrite", (s) => s.put(value, key(creds)));
    }
  } catch (error) {
    console.error("Playlist non enregistrée", error);
  }
}

export async function deleteCache(creds: XtreamCredentials): Promise<void> {
  try {
    if (useFiles()) await invoke("delete_cache", { key: fileKey(creds) });
    else await run("readwrite", (s) => s.delete(key(creds)));
  } catch {
    // Rien à supprimer.
  }
}
