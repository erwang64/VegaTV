import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import mpegts from "mpegts.js";

/**
 * Bureau : le flux direct passe par Rust. La webview le refuserait, car la redirection
 * des fournisseurs n'envoie pas d'en-tête CORS.
 */
export class TauriLoader extends (mpegts.BaseLoader as unknown as new (name: string) => mpegts.BaseLoader) {
  private controller = new AbortController();

  constructor() {
    super("tauri-loader");
    this._needStash = true;
  }

  destroy() {
    this.abort();
    super.destroy();
  }

  open(dataSource: { url: string }) {
    void this.read(dataSource.url);
  }

  abort() {
    this.controller.abort();
  }

  private async read(url: string) {
    const { signal } = this.controller;
    let received = 0;
    try {
      const response = await tauriFetch(url, { signal, headers: { Origin: "" } });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      this._status = mpegts.LoaderStatus.kBuffering;
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (signal.aborted) return void reader.cancel().catch(() => {});
        if (done) break;
        const chunk = value.slice().buffer;
        const start = received;
        received += chunk.byteLength;
        this.onDataArrival?.(chunk, start, received);
      }
      this._status = mpegts.LoaderStatus.kComplete;
      this.onComplete?.(0, received - 1);
    } catch (error) {
      if (signal.aborted) return;
      this._status = mpegts.LoaderStatus.kError;
      this.onError?.(mpegts.LoaderErrors.EXCEPTION as unknown as mpegts.LoaderErrors, { code: -1, msg: String(error) });
    }
  }
}
