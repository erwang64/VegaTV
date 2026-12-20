import { isTauri } from "@tauri-apps/api/core";
import mpegts from "mpegts.js";
import { useEffect, useRef, useState } from "react";
import { FFMPEG_INSTALL, hasFfmpeg } from "../lib/capabilities";
import { TauriLoader } from "../lib/tauriLoader";
import { streamUrl, type XtreamCredentials } from "../lib/xtream";
import type { Playback } from "./DetailModal";

const UNREADABLE =
  "Lecture impossible. Le flux est indisponible, ou son format n'est pas pris en charge par le navigateur.";
const START_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;

/**
 * converted : son converti par le backend
 * silent : fichier lu sans son, conversion proposée
 * no-ffmpeg / unsupported : pas de conversion possible
 */
type Sound = "ok" | "converted" | "silent" | "no-ffmpeg" | "unsupported";

const SOUND_MESSAGES: Partial<Record<Sound, string>> = {
  converted: "Son Dolby converti par FFmpeg",
  "no-ffmpeg": `Son Dolby non lisible ici : FFmpeg n'est pas détecté. Installez-le avec « ${FFMPEG_INSTALL} » puis relancez le backend.`,
  unsupported: "Le son de ce contenu (souvent Dolby) n'est pas pris en charge ici.",
};

export default function Player({
  playback,
  creds,
  onClose,
}: {
  playback: Playback;
  creds: XtreamCredentials;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const convert = useRef<() => void>(() => {});
  const [error, setError] = useState("");
  const [sound, setSound] = useState<Sound>("ok");

  useEffect(() => {
    const element = video.current!;
    const live = playback.kind === "live";
    const convertible = !isTauri() && (playback.ext === "ts" || playback.ext === "mkv");
    let stream: mpegts.Player | undefined;
    let cancelled = false;
    let retries = 0;
    let retryTimer: number | undefined;
    let silenceTimer: number | undefined;
    let startTimer: number | undefined;
    let hasAudio = true;
    let sourceUrl = "";
    setError("");
    setSound("ok");

    function closeStream() {
      window.clearTimeout(retryTimer);
      stream?.destroy();
      stream = undefined;
    }

    // Certains flux ne répondent jamais : sans cela l'écran resterait noir.
    function expectStart() {
      window.clearTimeout(startTimer);
      startTimer = window.setTimeout(() => setError(UNREADABLE), START_TIMEOUT_MS);
    }

    function openStream(url: string, converted: boolean) {
      closeStream();
      stream = mpegts.createPlayer(
        { type: "mpegts", isLive: true, url, hasAudio },
        { autoCleanupSourceBuffer: true, ...(isTauri() && { customLoader: TauriLoader as never }) },
      );
      // Coupure ou connexion précédente pas encore libérée par le fournisseur : on réessaie.
      const retry = () => {
        window.clearTimeout(retryTimer);
        if (retries++ >= MAX_RETRIES) return setError(UNREADABLE);
        retryTimer = window.setTimeout(() => openStream(url, converted), 3000);
      };
      // Chrome et Edge refusent souvent AC3 / EAC3.
      stream.on(mpegts.Events.MEDIA_INFO, ({ audioCodec }: { audioCodec?: string }) => {
        if (converted || !hasAudio || !/^(ac-3|ec-3)$/.test(audioCodec ?? "")) return;
        if (MediaSource.isTypeSupported(`audio/mp4;codecs="${audioCodec}"`)) return;
        hasAudio = false; // ignore les erreurs de ce flux pendant qu'on choisit
        void fixSound();
      });
      stream.on(mpegts.Events.ERROR, (type: string) => {
        if (type !== mpegts.ErrorTypes.MEDIA_ERROR || hasAudio) retry();
      });
      if (!converted || live) stream.on(mpegts.Events.LOADING_COMPLETE, retry);
      stream.attachMediaElement(element);
      stream.load();
      element.play()?.catch(() => {});
    }

    async function playConverted() {
      closeStream(); // le fournisseur n'autorise souvent qu'une connexion
      expectStart();
      hasAudio = true;
      retries = 0;
      setError("");
      setSound("converted");
      element.removeAttribute("src");
      element.load();
      retryTimer = window.setTimeout(() => openStream(sourceUrl.replace("/stream/", "/audio/"), true), 1000);
    }

    /** Direct dont le son n'est pas lisible : conversion, sinon image seule. */
    async function fixSound() {
      const available = !isTauri() && (await hasFfmpeg());
      if (cancelled) return;
      if (available) return playConverted();
      setSound(isTauri() ? "unsupported" : "no-ffmpeg");
      openStream(sourceUrl, false);
    }

    /** Les fichiers lus directement n'annoncent pas leur codec : on vérifie que du son est décodé. */
    function checkSilence() {
      window.clearTimeout(silenceTimer);
      silenceTimer = window.setTimeout(async () => {
        const decoded = (element as HTMLVideoElement & { webkitAudioDecodedByteCount?: number })
          .webkitAudioDecodedByteCount;
        if (stream || element.paused || decoded !== 0) return;
        if (!convertible) return setSound("unsupported");
        const available = await hasFfmpeg();
        if (!cancelled) setSound(available ? "silent" : "no-ffmpeg");
      }, 4000);
    }

    const onPlaying = () => {
      window.clearTimeout(startTimer);
      retries = 0;
      setError("");
      checkSilence();
    };
    element.addEventListener("playing", onPlaying);
    convert.current = playConverted;
    expectStart();

    streamUrl(creds, playback.kind, playback.id, playback.ext).then(
      (url) => {
        if (cancelled) return;
        sourceUrl = new URL(url, window.location.href).href;
        if (live && mpegts.isSupported()) return openStream(sourceUrl, false);
        element.src = sourceUrl;
        element.play()?.catch(() => {}); // les contrôles permettent de lancer à la main
      },
      (e: Error) => !cancelled && setError(e.message),
    );

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      window.clearTimeout(silenceTimer);
      element.removeEventListener("playing", onPlaying);
      closeStream();
      // Libère la connexion : la plupart des abonnements n'en autorisent qu'une.
      element.removeAttribute("src");
      element.load();
    };
  }, [creds, playback]);

  return (
    <div className="fixed inset-0 z-50 bg-black">
      <video
        ref={video}
        controls
        autoPlay
        playsInline
        onError={() => playback.kind !== "live" && video.current?.getAttribute("src") && setError(UNREADABLE)}
        className="size-full"
      />
      <div className="absolute inset-x-0 top-0 flex items-center gap-4 bg-linear-to-b from-black/80 to-transparent p-4">
        <button type="button" onClick={onClose} autoFocus aria-label="Retour" className="text-3xl">
          ←
        </button>
        <span className="truncate text-lg font-bold">{playback.title}</span>
      </div>
      {sound !== "ok" && !error && (
        <div role="status" className="absolute top-16 left-4 max-w-xl rounded bg-black/75 px-3 py-2 text-sm">
          {sound === "silent" ? (
            <button type="button" onClick={() => convert.current()} className="font-bold underline">
              Pas de son ? Le convertir (reprend au début, sans avance rapide)
            </button>
          ) : (
            SOUND_MESSAGES[sound]
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="absolute inset-x-6 top-1/2 mx-auto max-w-lg -translate-y-1/2 rounded bg-panel p-5 text-center">
          {error}
        </p>
      )}
    </div>
  );
}
