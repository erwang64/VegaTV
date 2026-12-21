import { invoke, isTauri } from "@tauri-apps/api/core";

/** Un téléchargement en cours, lu à la demande. */
export interface Source {
  /** Octets restants à partir de la position demandée, si connus. */
  length?: number;
  /** Prochains octets, ou null à la fin. */
  read(): Promise<Uint8Array<ArrayBuffer> | null>;
  close(): void;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    reason?: string,
  ) {
    super(reason ? `HTTP ${status} : ${reason}` : `HTTP ${status}`);
  }
}

let streams = 0;

/** Application : par Rust. */
async function openNative(url: string, start: number, signal: AbortSignal): Promise<Source> {
  const id = ++streams;
  const close = () => void invoke("stream_close", { id });
  const { status, length, reason } = await invoke<{ status: number; length: number | null; reason: string | null }>(
    "stream_open",
    { id, url, start },
  );
  if (status < 200 || status > 299 || (start > 0 && status !== 206)) {
    close();
    throw new HttpError(status, reason ?? undefined);
  }
  signal.addEventListener("abort", close, { once: true });
  if (signal.aborted) close();
  return {
    length: length ?? undefined,
    async read() {
      const data = await invoke<ArrayBuffer>("stream_read", { id });
      return data.byteLength ? new Uint8Array(data) : null;
    },
    close,
  };
}

/** Navigateur : l'adresse est celle du backend. */
async function openWeb(url: string, start: number, signal: AbortSignal): Promise<Source> {
  const controller = new AbortController();
  const close = () => controller.abort();
  signal.addEventListener("abort", close, { once: true });
  if (signal.aborted) close();
  const response = await fetch(url, {
    signal: controller.signal,
    headers: start > 0 ? { Range: `bytes=${start}-` } : undefined,
  });
  if (!response.ok || !response.body || (start > 0 && response.status !== 206)) {
    close();
    throw new HttpError(response.status);
  }
  const reader = response.body.getReader();
  return {
    length: Number(response.headers.get("content-length")) || undefined,
    read: async () => (await reader.read()).value ?? null,
    close,
  };
}

export const openSource = (url: string, start: number, signal: AbortSignal): Promise<Source> =>
  isTauri() ? openNative(url, start, signal) : openWeb(url, start, signal);
