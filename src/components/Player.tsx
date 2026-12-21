import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import mpegts from "mpegts.js";
import { useEffect, useRef, useState } from "react";
import { streamUrl, type XtreamCredentials } from "../lib/xtream";
import { dolbySupported } from "../media/core";
import { MkvPlayer } from "../media/mkvPlayer";
import { TsLoader } from "../media/tsLoader";
import type { Playback } from "./DetailModal";
import { FavoriteButton } from "./Favorites";

const UNREADABLE =
  "Lecture impossible. Le flux est indisponible, ou son format n'est pas pris en charge sur cet appareil.";
const START_TIMEOUT_MS = 40_000;
const MAX_RETRIES = 3;
/** Au-delà de ce retard (pause, coupure), on propose de revenir au direct. */
const LATE_SECONDS = 5;
/** Fréquence d'enregistrement de la position d'un film. */
const SAVE_EVERY_MS = 5000;

const clock = (seconds: number) => {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${m}:${String(s % 60).padStart(2, "0")}`;
};

export default function Player({
  playback,
  creds,
  resumeAt = 0,
  onProgress,
  onClose,
}: {
  playback: Playback;
  creds: XtreamCredentials;
  /** Secondes où reprendre un film ou un épisode. */
  resumeAt?: number;
  /** Position atteinte, pour l'historique. */
  onProgress?: (playback: Playback, position: number, duration: number) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const [silent, setSilent] = useState(false);
  const [late, setLate] = useState(false);
  const goLive = useRef(() => {});
  // Lus au démarrage seulement : les changer ne doit pas relancer la lecture.
  const resume = useRef(resumeAt);
  const report = useRef(onProgress);
  report.current = onProgress;
  const [resumed, setResumed] = useState(0);

  useEffect(() => {
    const element = video.current!;
    const live = playback.kind === "live";
    let stream: mpegts.Player | undefined;
    let mkv: MkvPlayer | undefined;
    let cancelled = false;
    let retries = 0;
    let retryTimer: number | undefined;
    let silenceTimer: number | undefined;
    let tsUrl = "";
    // Repère pris au démarrage : le retard est le temps écoulé qui n'a pas été lu.
    let origin: { clock: number; time: number } | undefined;
    const lost = () => (origin ? (performance.now() - origin.clock) / 1000 - (element.currentTime - origin.time) : 0);
    setLate(false);
    setError("");
    setSilent(false);

    // Détail technique affiché sous l'erreur : indique si le problème vient du codec, du réseau ou du conteneur.
    let detail = `format ${playback.ext}`;
    const fail = (reason?: unknown) => {
      if (reason instanceof Error) detail += `, ${reason.message}`;
      if (!cancelled) setError(`${UNREADABLE}\n(${detail})`);
    };
    // Certains flux ne répondent jamais : sans cela l'écran resterait noir.
    const startTimer = window.setTimeout(() => fail(new Error("délai dépassé")), START_TIMEOUT_MS);

    function openTs(url: string) {
      stream?.destroy();
      origin = undefined;
      setLate(false);
      stream = mpegts.createPlayer(
        { type: "mpegts", isLive: true, url },
        { autoCleanupSourceBuffer: true, customLoader: TsLoader as never },
      );
      // Coupure ou connexion précédente pas encore libérée par le fournisseur : on réessaie.
      const retry = () => {
        window.clearTimeout(retryTimer);
        if (retries++ >= MAX_RETRIES) return fail();
        retryTimer = window.setTimeout(() => openTs(url), 3000);
      };
      stream.on(mpegts.Events.ERROR, (_t: string, info: string) => {
        detail += `, ${info}`;
        retry();
      });
      if (live) stream.on(mpegts.Events.LOADING_COMPLETE, retry);
      stream.attachMediaElement(element);
      stream.load();
      play();
    }

    function play() {
      element.play()?.catch(() => {}); // les contrôles permettent de lancer à la main
    }

    async function open() {
      const url = new URL(await streamUrl(creds, playback.kind, playback.id, playback.ext), window.location.href).href;
      if (cancelled) return;
      if (playback.ext === "ts" && mpegts.isSupported()) return openTs((tsUrl = url));
      if (playback.ext === "mkv" && !dolbySupported()) {
        mkv = new MkvPlayer(element, url, (e) => fail(e instanceof Error ? e : new Error(String(e))));
        // Si l'examen échoue, le navigateur tente sa chance.
        const result = await mkv.start().catch((e: Error) => {
          detail += `, examen MKV: ${e?.message ?? e}`;
          return undefined;
        });
        if (cancelled) return;
        if (result?.started) return play();
        detail += `, codec ${result?.info?.video || "?"}/${result?.info?.audio || "?"}, convertible ${result?.info?.convertible}`;
        mkv.destroy();
        mkv = undefined;
      }
      // Application : la webview refuse les adresses http, Rust relaie le flux.
      element.src = isTauri() ? convertFileSrc(url, "vegastream") : url;
      play();
    }

    const onPlaying = () => {
      window.clearTimeout(startTimer);
      retries = 0;
      setError("");
      origin ??= { clock: performance.now(), time: element.currentTime };
      // Le navigateur n'annonce pas un son illisible (DTS par exemple) : on vérifie qu'il en décode.
      window.clearTimeout(silenceTimer);
      silenceTimer = window.setTimeout(() => {
        const { webkitAudioDecodedByteCount: decoded } = element as { webkitAudioDecodedByteCount?: number };
        if (!element.paused && decoded === 0) setSilent(true);
      }, 4000);
    };
    const onMediaError = () => {
      if (stream || !element.getAttribute("src")) return;
      const e = element.error;
      fail(new Error(`erreur média ${e?.code ?? "?"} ${e?.message ?? ""}`.trim()));
    };
    const lateTimer = live ? window.setInterval(() => setLate(lost() > LATE_SECONDS), 1000) : undefined;
    goLive.current = () => {
      const behind = lost();
      const { buffered } = element;
      const ahead = buffered.length ? buffered.end(buffered.length - 1) - element.currentTime : 0;
      setLate(false);
      // Le retard est encore en mémoire : on saute. Sinon on rouvre le flux.
      if (ahead >= behind + 2) {
        element.currentTime += behind;
        play();
      } else if (tsUrl) {
        retries = 0;
        window.clearTimeout(retryTimer);
        openTs(tsUrl);
      }
    };
    // Reprise : on saute à la position enregistrée dès que la durée est connue.
    let ready = live || resume.current <= 0;
    const onMetadata = () => {
      if (ready) return;
      ready = true;
      const { duration } = element;
      const target = resume.current;
      if (!Number.isFinite(duration) || target < duration - 10) {
        element.currentTime = target;
        setResumed(target);
      }
    };
    // Rien n'est enregistré avant la reprise : la position 0 effacerait celle d'avant.
    const save = () => {
      if (live || !ready || element.currentTime <= 0) return;
      report.current?.(playback, element.currentTime, element.duration);
    };
    const saveTimer = live ? undefined : window.setInterval(() => !element.paused && save(), SAVE_EVERY_MS);
    element.addEventListener("loadedmetadata", onMetadata);
    element.addEventListener("pause", save);
    element.addEventListener("ended", save);
    element.addEventListener("playing", onPlaying);
    element.addEventListener("error", onMediaError);
    open().catch((e: Error) => !cancelled && setError(e.message));

    return () => {
      save();
      window.clearInterval(saveTimer);
      element.removeEventListener("loadedmetadata", onMetadata);
      element.removeEventListener("pause", save);
      element.removeEventListener("ended", save);
      cancelled = true;
      window.clearTimeout(startTimer);
      window.clearTimeout(retryTimer);
      window.clearTimeout(silenceTimer);
      window.clearInterval(lateTimer);
      element.removeEventListener("playing", onPlaying);
      element.removeEventListener("error", onMediaError);
      stream?.destroy();
      mkv?.destroy();
      // Libère la connexion : la plupart des abonnements n'en autorisent qu'une.
      element.removeAttribute("src");
      element.load();
    };
  }, [creds, playback]);

  return (
    <div className="fixed inset-0 z-50 bg-black">
      <video ref={video} controls autoPlay playsInline className="size-full" />
      <div className="absolute inset-x-0 top-0 flex items-center gap-4 bg-linear-to-b from-black/80 to-transparent p-4">
        <button type="button" onClick={onClose} autoFocus aria-label="Retour" className="text-3xl">
          ←
        </button>
        <span className="truncate text-lg font-bold">{playback.title}</span>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          {playback.kind === "live" &&
            (late ? (
              <button type="button" onClick={() => goLive.current()} className="rounded bg-white px-4 py-2 text-sm font-bold text-black hover:bg-white/80">
                Revenir au direct
              </button>
            ) : (
              <span className="flex items-center gap-2 text-sm font-bold">
                <span aria-hidden className="size-2.5 rounded-full bg-red-500" /> En direct
              </span>
            ))}
          <FavoriteButton item={playback.item} />
        </div>
      </div>
      {resumed > 0 && !error && (
        <ResumeNotice
          at={resumed}
          onRestart={() => {
            if (video.current) video.current.currentTime = 0;
            setResumed(0);
          }}
          onDismiss={() => setResumed(0)}
        />
      )}
      {silent && !error && (
        <p role="status" className="absolute top-16 left-4 rounded bg-black/75 px-3 py-2 text-sm">
          Le format du son de ce contenu n'est pas pris en charge.
        </p>
      )}
      {error && (
        <p role="alert" className="absolute inset-x-6 top-1/2 mx-auto max-w-lg -translate-y-1/2 whitespace-pre-line rounded bg-panel p-5 text-center">
          {error}
        </p>
      )}
    </div>
  );
}

function ResumeNotice({ at, onRestart, onDismiss }: { at: number; onRestart: () => void; onDismiss: () => void }) {
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss.current(), 8000);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div role="status" className="absolute bottom-20 left-4 flex items-center gap-4 rounded bg-black/80 px-4 py-3 text-sm">
      <span>Reprise à {clock(at)}</span>
      <button type="button" onClick={onRestart} className="rounded bg-white px-3 py-1.5 font-bold text-black hover:bg-white/80">
        Reprendre du début
      </button>
    </div>
  );
}
