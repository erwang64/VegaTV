import wasmUrl from "./vega_media.wasm?url";

interface Exports {
  memory: WebAssembly.Memory;
  input(length: number): number;
  output(index: number): number;
  output_length(index: number): number;
  ts_push(): void;
  mkv_push(): void;
  mkv_finish(): void;
  mkv_seek(position: number): void;
  mkv_load_cues(): number;
  mkv_cue(time: number): number;
  mkv_info(): number;
}

export interface MkvInfo {
  /** Son Dolby et image que nous savons recopier. */
  convertible: boolean;
  /** Codec vidéo au format MSE, vide si inconnu. */
  video: string;
  audio: string;
  duration: number;
  /** Position de l'index, s'il reste à charger. */
  cues: number | null;
}

type Bytes = Uint8Array<ArrayBuffer>;

let compiled: Promise<WebAssembly.Module> | undefined;

/**
 * Notre convertisseur (dossier media-core, écrit en Rust). Une instance par lecture :
 * rien ne se mélange et la mémoire est rendue à la fin.
 */
export class MediaCore {
  private constructor(private readonly wasm: Exports) {}

  static async create(): Promise<MediaCore> {
    compiled ??= fetch(wasmUrl)
      .then((response) => response.arrayBuffer())
      .then((bytes) => WebAssembly.compile(bytes));
    compiled.catch(() => (compiled = undefined));
    const instance = await WebAssembly.instantiate(await compiled, {});
    return new MediaCore(instance.exports as unknown as Exports);
  }

  private write(data: Uint8Array) {
    const pointer = this.wasm.input(data.byteLength);
    new Uint8Array(this.wasm.memory.buffer, pointer, data.byteLength).set(data);
  }

  private read(index: number): Bytes {
    const { buffer } = this.wasm.memory;
    return new Uint8Array(buffer, this.wasm.output(index), this.wasm.output_length(index)).slice() as Bytes;
  }

  /** Flux TS : renvoie le même flux, son Dolby converti en AAC. */
  convertTs(data: Uint8Array): Bytes {
    this.write(data);
    this.wasm.ts_push();
    return this.read(0);
  }

  /** MKV : renvoie des fragments MP4 à ajouter au lecteur. */
  pushMkv(data: Uint8Array): { video: Bytes; audio: Bytes } {
    this.write(data);
    this.wasm.mkv_push();
    return { video: this.read(0), audio: this.read(1) };
  }

  finishMkv(): { video: Bytes; audio: Bytes } {
    this.wasm.mkv_finish();
    return { video: this.read(0), audio: this.read(1) };
  }

  mkvInfo(): MkvInfo | undefined {
    if (!this.wasm.mkv_info()) return undefined;
    return JSON.parse(new TextDecoder().decode(this.read(2))) as MkvInfo;
  }

  seekMkv(position: number) {
    this.wasm.mkv_seek(position);
  }

  loadMkvCues(data: Uint8Array): boolean {
    this.write(data);
    return this.wasm.mkv_load_cues() === 1;
  }

  /** Position du point d'accès avant cet instant, ou undefined sans index. */
  mkvCue(time: number): number | undefined {
    const position = this.wasm.mkv_cue(time);
    return position < 0 ? undefined : position;
  }
}

/** Certains systèmes (Apple surtout) lisent déjà le Dolby : inutile de convertir. */
export function dolbySupported(): boolean {
  const Source = mediaSource();
  return !!Source && ["ac-3", "ec-3"].every((codec) => Source.isTypeSupported(`audio/mp4;codecs="${codec}"`));
}

/** Sur iPhone, seule la variante « Managed » existe. */
export function mediaSource(): typeof MediaSource | undefined {
  const scope = window as unknown as { ManagedMediaSource?: typeof MediaSource; MediaSource?: typeof MediaSource };
  return scope.MediaSource ?? scope.ManagedMediaSource;
}
