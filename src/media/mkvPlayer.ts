import { mediaSource, MediaCore, type MkvInfo } from "./core";
import { openSource, type Source } from "./source";

/** Secondes téléchargées en avance, et gardées derrière la lecture. */
const AHEAD = 30;
const BEHIND = 15;
const MAX_RETRIES = 5;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Lit un film MKV au son Dolby : le fichier est converti en MP4 à la volée.
 * La barre de lecture fonctionne grâce à l'index du fichier.
 */
export class MkvPlayer {
  private readonly controller = new AbortController();
  private core!: MediaCore;
  private info!: MkvInfo;
  private source?: Source;
  private media!: MediaSource;
  private objectUrl = "";
  private video!: SourceBuffer;
  private audio!: SourceBuffer;
  /** Taille du fichier et position du prochain octet. */
  private size = 0;
  private position = 0;
  /** Change à chaque saut : la boucle de lecture précédente s'arrête. */
  private generation = 0;
  private loop: Promise<void> = Promise.resolve();
  private seekTimer?: number;

  constructor(
    private readonly element: HTMLVideoElement,
    private readonly url: string,
    private readonly onError: (error: unknown) => void,
  ) {}

  /**
   * Examine le fichier et démarre s'il a besoin d'être converti.
   * Sinon renvoie sa description : le navigateur le lira tout seul.
   */
  async start(): Promise<{ started: boolean; info?: MkvInfo }> {
    this.core = await MediaCore.create();
    await this.open(0);
    this.size = this.source?.length ?? 0;
    const first: { video: Uint8Array<ArrayBuffer>; audio: Uint8Array<ArrayBuffer> }[] = [];
    let info: MkvInfo | undefined;
    while (!info && this.position < 32e6) {
      const data = await this.source!.read();
      if (!data) break;
      this.position += data.byteLength;
      first.push(this.core.pushMkv(data));
      info = this.core.mkvInfo();
    }
    const Media = mediaSource();
    const videoType = `video/mp4;codecs="${info?.video}"`;
    if (this.controller.signal.aborted || !info?.convertible || !Media?.isTypeSupported(videoType)) {
      this.destroy();
      return { started: false, info };
    }
    this.info = info;
    this.media = new Media();
    this.objectUrl = URL.createObjectURL(this.media);
    this.element.disableRemotePlayback = true; // exigé sur iPhone
    const opened = new Promise((resolve) => this.media.addEventListener("sourceopen", resolve, { once: true }));
    this.element.src = this.objectUrl;
    await opened;
    if (this.controller.signal.aborted) return { started: true, info };
    this.video = this.media.addSourceBuffer(videoType);
    this.audio = this.media.addSourceBuffer('audio/mp4;codecs="mp4a.40.2"');
    if (info.duration > 0) this.media.duration = info.duration;
    this.element.addEventListener("seeking", this.onSeeking);

    const generation = this.generation;
    this.loop = (async () => {
      for (const part of first) await this.append(part, generation);
      await this.run(generation);
    })().catch(this.fail);
    return { started: true, info };
  }

  destroy() {
    this.controller.abort();
    this.generation++;
    window.clearTimeout(this.seekTimer);
    this.source?.close();
    this.element.removeEventListener("seeking", this.onSeeking);
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
  }

  private fail = (error: unknown) => {
    if (!this.controller.signal.aborted) this.onError(error);
  };

  /** Le fournisseur met parfois un instant à libérer la connexion précédente : on insiste. */
  private async open(position: number) {
    this.source?.close();
    for (let attempt = 0; ; attempt++) {
      try {
        this.source = await openSource(this.url, position, this.controller.signal);
        this.position = position;
        return;
      } catch (error) {
        if (this.controller.signal.aborted || attempt >= MAX_RETRIES) throw error;
        await wait(1000);
      }
    }
  }

  private async run(generation: number) {
    let failures = 0;
    while (generation === this.generation) {
      if (this.ahead() > AHEAD) {
        await wait(250);
        continue;
      }
      const data = await this.source!.read().catch(() => null);
      if (generation !== this.generation) return;
      if (data) {
        failures = 0;
        this.position += data.byteLength;
        await this.append(this.core.pushMkv(data), generation);
      } else if (this.size && this.position < this.size) {
        // Coupure : on reprend où l'on en était.
        if (failures++ >= MAX_RETRIES) throw new Error("connexion perdue");
        await this.open(this.position);
      } else {
        await this.append(this.core.finishMkv(), generation);
        if (generation === this.generation && this.media.readyState === "open") this.media.endOfStream();
        return;
      }
    }
  }

  /** Secondes disponibles après la position de lecture. */
  private ahead(): number {
    const { buffered, currentTime } = this.element;
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) <= currentTime + 0.5 && buffered.end(i) >= currentTime) return buffered.end(i) - currentTime;
    }
    return 0;
  }

  private async append(part: { video: Uint8Array<ArrayBuffer>; audio: Uint8Array<ArrayBuffer> }, generation: number) {
    for (const [buffer, data] of [
      [this.video, part.video],
      [this.audio, part.audio],
    ] as const) {
      while (data.byteLength > 0 && generation === this.generation) {
        try {
          buffer.appendBuffer(data);
          await this.updated(buffer);
          break;
        } catch (error) {
          if (!(error instanceof DOMException) || error.name !== "QuotaExceededError") throw error;
          // Mémoire pleine (4K) : on libère le passé, puis on attend que la lecture avance.
          await this.clean(buffer);
          await wait(500);
        }
      }
    }
    // Le son ou l'image commence parfois un peu après l'instant demandé.
    const { element } = this;
    const { buffered } = element;
    if (element.readyState < 3 && !this.ahead()) {
      for (let i = 0; i < buffered.length; i++) {
        const gap = buffered.start(i) - element.currentTime;
        if (gap > 0 && gap < 2) {
          element.currentTime = buffered.start(i) + 0.01;
          break;
        }
      }
    }
  }

  private async updated(buffer: SourceBuffer) {
    if (buffer.updating) {
      await new Promise((resolve) => buffer.addEventListener("updateend", resolve, { once: true }));
    }
    if (this.element.error) throw this.element.error;
  }

  private async clean(buffer: SourceBuffer) {
    const end = this.element.currentTime - BEHIND;
    if (end <= 0 || buffer.buffered.length === 0 || buffer.buffered.start(0) >= end) return;
    buffer.remove(0, end);
    await this.updated(buffer);
  }

  private onSeeking = () => {
    window.clearTimeout(this.seekTimer);
    if (this.ahead() > 0) return;
    // Laisse le temps de faire glisser la barre sans tout recharger à chaque pixel.
    this.seekTimer = window.setTimeout(() => {
      const generation = ++this.generation;
      this.source?.close();
      this.loop = this.loop.then(() => this.seek(generation)).catch(this.fail);
    }, 250);
  };

  private async seek(generation: number) {
    if (generation !== this.generation) return;
    const time = this.element.currentTime;
    if (this.info.cues !== null) {
      await this.loadCues(this.info.cues, generation);
      this.info.cues = null;
      if (generation !== this.generation) return;
    }
    // Sans index, la position est estimée d'après la taille du fichier, un peu en avance.
    const ratio = Math.max(0, time - 10) / (this.info.duration || 1);
    const position = this.core.mkvCue(time) ?? Math.floor(Math.min(ratio, 1) * this.size);
    for (const buffer of [this.video, this.audio]) {
      if (this.media.readyState === "open") buffer.abort();
      // Repartir d'un tampon vide évite de mélanger deux passages du film.
      if (buffer.buffered.length) {
        buffer.remove(0, Infinity);
        await this.updated(buffer);
      }
    }
    this.core.seekMkv(position);
    await this.open(position);
    await this.run(generation);
  }

  /** L'index est souvent à la fin du fichier. */
  private async loadCues(position: number, generation: number) {
    try {
      await this.open(position);
      let data = new Uint8Array();
      while (generation === this.generation && data.byteLength < 16e6) {
        const chunk = await this.source!.read();
        if (!chunk) return;
        const joined = new Uint8Array(data.byteLength + chunk.byteLength);
        joined.set(data);
        joined.set(chunk, data.byteLength);
        data = joined;
        if (this.core.loadMkvCues(data)) return;
      }
    } catch {
      // Index illisible : la position sera estimée.
    }
  }
}
