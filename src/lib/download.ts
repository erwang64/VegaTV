import { Channel, invoke } from "@tauri-apps/api/core";

export type OnProgress = (received: number, total?: number) => void;

/** Bureau : Rust télécharge et ne renvoie que le résultat, bien plus vite que par la webview. */
export async function downloadNative(url: string, onProgress: OnProgress): Promise<Response> {
  const channel = new Channel<{ received: number; total: number | null }>();
  channel.onmessage = ({ received, total }) => onProgress(received, total ?? undefined);
  try {
    return new Response(await invoke<ArrayBuffer>("download", { url, onProgress: channel }));
  } catch (error) {
    const status = /^statut (\d+)$/.exec(String(error))?.[1];
    if (status) return new Response(null, { status: Number(status) });
    throw error;
  }
}

/** Web : lit la réponse morceau par morceau pour suivre l'avancement. */
export async function readWithProgress(response: Response, onProgress: OnProgress): Promise<Response> {
  if (!response.ok || !response.body) return response;
  const total = Number(response.headers.get("content-length")) || undefined;
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let received = 0;
  let last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    if (performance.now() - last > 150) {
      last = performance.now();
      onProgress(received, total);
    }
  }
  onProgress(received, total);
  return new Response(new Blob(chunks));
}
