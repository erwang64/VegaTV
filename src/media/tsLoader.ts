import mpegts from "mpegts.js";
import { dolbySupported, MediaCore } from "./core";
import { openSource } from "./source";

const Base = mpegts.BaseLoader as unknown as new (name: string) => mpegts.BaseLoader;

/** Alimente mpegts.js en convertissant le son Dolby au passage. */
export class TsLoader extends Base {
  private controller = new AbortController();

  constructor() {
    super("vega-ts-loader");
    this._needStash = true;
  }

  destroy() {
    this.abort();
    super.destroy();
  }

  abort() {
    this.controller.abort();
  }

  open({ url }: { url: string }) {
    const { signal } = this.controller;
    let received = 0;
    const read = async () => {
      const core = dolbySupported() ? undefined : await MediaCore.create();
      const source = await openSource(url, 0, signal);
      this._status = mpegts.LoaderStatus.kBuffering;
      for (;;) {
        const data = await source.read();
        if (signal.aborted) return;
        if (!data) break;
        const chunk = core ? core.convertTs(data) : data;
        if (chunk.byteLength === 0) continue;
        const start = received;
        received += chunk.byteLength;
        this.onDataArrival?.(chunk.slice().buffer, start, received);
      }
      this._status = mpegts.LoaderStatus.kComplete;
      this.onComplete?.(0, received - 1);
    };
    read().catch((error) => {
      if (signal.aborted) return;
      this._status = mpegts.LoaderStatus.kError;
      this.onError?.(mpegts.LoaderErrors.EXCEPTION as unknown as mpegts.LoaderErrors, { code: -1, msg: String(error) });
    });
  }
}
