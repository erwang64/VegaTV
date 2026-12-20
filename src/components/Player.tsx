import mpegts from "mpegts.js";
import { useEffect, useRef, useState } from "react";
import { streamUrl, type XtreamCredentials } from "../lib/xtream";
import type { Playback } from "./DetailModal";

const UNREADABLE =
  "Lecture impossible. Le flux est indisponible, ou son format n'est pas pris en charge par le navigateur.";
const START_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;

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
  const [error, setError] = useState("");
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    const element = video.current!;
    const live = playback.kind === "live";
    let stream: mpegts.Player | undefined;
    let cancelled = false;
    let retries = 0;
    let retryTimer: number | undefined;
    setError("");
    setMuted(false);
    let hasAudio = true;

    // Certains flux ne répondent jamais : sans cela l'écran resterait noir.
    const startTimer = window.setTimeout(() => setError(UNREADABLE), START_TIMEOUT_MS);
    const onPlaying = () => {
      window.clearTimeout(startTimer);
      retries = 0;
      setError("");
    };
    element.addEventListener("playing", onPlaying);

    function closeStream() {
      stream?.destroy();
      stream = undefined;
    }

    function openLive(url: string) {
      closeStream();
      stream = mpegts.createPlayer(
        { type: "mpegts", isLive: true, url, hasAudio },
        { autoCleanupSourceBuffer: true },
      );
      // Coupure ou connexion précédente pas encore libérée par le fournisseur : on réessaie.
      const retry = () => {
        window.clearTimeout(retryTimer);
        if (retries++ >= MAX_RETRIES) return setError(UNREADABLE);
        retryTimer = window.setTimeout(() => openLive(url), 3000);
      };
      // Edge et Chrome refusent souvent AC3 / EAC3 : on garde au moins l'image.
      stream.on(mpegts.Events.MEDIA_INFO, ({ audioCodec }: { audioCodec?: string }) => {
        if (!hasAudio || !/^(ac-3|ec-3)$/.test(audioCodec ?? "")) return;
        if (MediaSource.isTypeSupported(`audio/mp4;codecs="${audioCodec}"`)) return;
        hasAudio = false;
        setMuted(true);
        window.setTimeout(() => !cancelled && openLive(url));
      });
      stream.on(mpegts.Events.ERROR, (type: string) => {
        if (type !== mpegts.ErrorTypes.MEDIA_ERROR || hasAudio) retry();
      });
      stream.on(mpegts.Events.LOADING_COMPLETE, retry);
      stream.attachMediaElement(element);
      stream.load();
      element.play().catch(() => {});
    }

    streamUrl(creds, playback.kind, playback.id, playback.ext).then(
      (url) => {
        if (cancelled) return;
        if (live && mpegts.isSupported()) return openLive(new URL(url, window.location.href).href);
        element.src = url;
        element.play().catch(() => {}); // les contrôles permettent de lancer à la main
      },
      (e: Error) => !cancelled && setError(e.message),
    );

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      window.clearTimeout(retryTimer);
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
      {muted && !error && (
        <p role="status" className="absolute top-16 left-4 rounded bg-black/70 px-3 py-1.5 text-sm">
          Son non pris en charge par ce navigateur (Dolby AC3 / EAC3)
        </p>
      )}
      {error && (
        <p role="alert" className="absolute inset-x-6 top-1/2 mx-auto max-w-lg -translate-y-1/2 rounded bg-panel p-5 text-center">
          {error}
        </p>
      )}
    </div>
  );
}
