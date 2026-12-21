import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";

/** Laisse l'intro et le premier chargement passer avant de vérifier. */
const CHECK_DELAY_MS = 4000;

type State =
  | { step: "idle" }
  | { step: "available"; update: Update }
  | { step: "downloading"; update: Update; received: number; total?: number }
  | { step: "installing"; update: Update }
  | { step: "failed"; update: Update };

/**
 * Propose la dernière release GitHub. Le setup téléchargé est vérifié avec notre clé publique,
 * puis lancé : il ferme l'application, la met à jour et la relance.
 */
export function UpdateNotice() {
  const [state, setState] = useState<State>({ step: "idle" });

  useEffect(() => {
    if (!isTauri() || import.meta.env.DEV) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      // Hors ligne ou GitHub indisponible : on réessaiera au prochain lancement.
      check()
        .then((update) => !cancelled && update && setState({ step: "available", update }))
        .catch(() => {});
    }, CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  async function install(update: Update) {
    setState({ step: "downloading", update, received: 0 });
    let received = 0;
    let total: number | undefined;
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") total = event.data.contentLength;
        if (event.event === "Progress") {
          received += event.data.chunkLength;
          setState({ step: "downloading", update, received, total });
        }
        if (event.event === "Finished") setState({ step: "installing", update });
      });
      // Sous Windows l'installateur a déjà fermé l'application ; ailleurs on la relance.
      await relaunch();
    } catch {
      setState({ step: "failed", update });
    }
  }

  const visible = state.step !== "idle";
  const percent = state.step === "downloading" && state.total ? Math.round((state.received / state.total) * 100) : undefined;

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="status"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          className="fixed right-4 bottom-4 z-90 w-80 rounded-lg border border-white/10 bg-panel p-4 shadow-2xl"
        >
          <p className="font-bold">
            {state.step === "failed" ? "La mise à jour a échoué" : `VegaTV ${state.update.version} est disponible`}
          </p>
          <p className="mt-1 text-sm text-white/60">
            {state.step === "available" && `Vous utilisez la version ${state.update.currentVersion}.`}
            {state.step === "downloading" && `Téléchargement… ${percent !== undefined ? `${percent} %` : ""}`}
            {state.step === "installing" && "Installation : VegaTV va redémarrer."}
            {state.step === "failed" && "Vérifiez votre connexion et réessayez."}
          </p>

          {(state.step === "downloading" || state.step === "installing") && (
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/15">
              <motion.div
                className="h-full bg-vega"
                animate={{ width: state.step === "installing" ? "100%" : `${percent ?? 5}%` }}
                transition={{ ease: "linear", duration: 0.2 }}
              />
            </div>
          )}

          {(state.step === "available" || state.step === "failed") && (
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => void install(state.update)}
                className="rounded bg-white px-4 py-2 text-sm font-bold text-black hover:bg-white/80"
              >
                {state.step === "failed" ? "Réessayer" : "Mettre à jour"}
              </button>
              <button
                type="button"
                onClick={() => setState({ step: "idle" })}
                className="rounded px-4 py-2 text-sm font-semibold text-white/60 hover:text-white"
              >
                Plus tard
              </button>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
