import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { isAndroid } from "./platform";

const REPO = "erwang64/VegaTV";

/** Une version plus récente, prête à être installée. */
export interface Available {
  version: string;
  currentVersion: string;
  /** Télécharge puis installe ; `onProgress` reçoit une fraction de 0 à 1 quand la taille est connue. */
  install(onProgress: (fraction?: number) => void): Promise<void>;
}

/** L'installateur d'Android attend que l'utilisateur autorise VegaTV à installer des applications. */
export class PermissionNeeded extends Error {}

/** Compare deux versions « 1.2.3 » : positif si a est plus récente. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => v.replace(/^v/, "").split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  }
  return 0;
}

/** Bureau : plugin officiel, setup signé et vérifié avec notre clé publique. */
async function checkDesktop(): Promise<Available | undefined> {
  const [{ check }, { relaunch }] = await Promise.all([import("@tauri-apps/plugin-updater"), import("@tauri-apps/plugin-process")]);
  const update = await check();
  if (!update) return undefined;
  return {
    version: update.version,
    currentVersion: update.currentVersion,
    async install(onProgress) {
      let received = 0;
      let total: number | undefined;
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") total = event.data.contentLength;
        if (event.event === "Progress") {
          received += event.data.chunkLength;
          onProgress(total ? received / total : undefined);
        }
        if (event.event === "Finished") onProgress(1);
      });
      // Sous Windows l'installateur a déjà fermé l'application ; ailleurs on la relance.
      await relaunch();
    },
  };
}

/** Android : l'APK de la dernière release GitHub, installé par le système. */
async function checkAndroid(): Promise<Available | undefined> {
  const response = await tauriFetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!response.ok) return undefined;
  const release = (await response.json()) as { tag_name: string; assets: { name: string; browser_download_url: string }[] };
  const apk = release.assets.find((a) => a.name.toLowerCase().endsWith(".apk"));
  const version = release.tag_name.replace(/^v/, "");
  if (!apk || compareVersions(version, __APP_VERSION__) <= 0) return undefined;
  let downloaded = "";
  return {
    version,
    currentVersion: __APP_VERSION__,
    async install(onProgress) {
      if (!downloaded) {
        const progress = new Channel<{ received: number; total: number | null }>();
        progress.onmessage = ({ received, total }) => onProgress(total ? received / total : undefined);
        downloaded = await invoke<string>("download_update", { url: apk.browser_download_url, onProgress: progress });
      }
      try {
        await invoke("install_update", { path: downloaded });
      } catch (error) {
        if (String(error).includes("autorisation")) throw new PermissionNeeded();
        throw error;
      }
    },
  };
}

export async function checkForUpdate(): Promise<Available | undefined> {
  if (!isTauri()) return undefined;
  return isAndroid ? checkAndroid() : checkDesktop();
}
