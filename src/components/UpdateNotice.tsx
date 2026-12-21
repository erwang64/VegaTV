import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { isTV } from "../lib/platform";
import { checkForUpdate, PermissionNeeded, type Available } from "../lib/update";

/** Laisse l'intro et le premier chargement passer avant de vérifier. */
const CHECK_DELAY_MS = 4000;

type State =
  | { step: "idle" }
  | { step: "available"; update: Available }
  | { step: "downloading"; update: Available; fraction?: number }
  | { step: "installing"; update: Available }
  | { step: "permission"; update: Available }
  | { step: "failed"; update: Available };

/**
 * Propose la dernière release GitHub. Bureau : le setup signé ferme l'application, la met à jour
 * et la relance. Android : l'installateur du système remplace l'application.
 */
export function UpdateNotice() {
  const [state, setState] = useState<State>({ step: "idle" });

  useEffect(() => {
    if (import.meta.env.DEV) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      // Hors ligne ou GitHub indisponible : on réessaiera au prochain lancement.
      checkForUpdate()
        .then((update) => !cancelled && update && setState({ step: "available", update }))
        .catch(() => {});
    }, CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  async function install(update: Available) {
    setState({ step: "downloading", update });
    try {
      await update.install((fraction) =>
        setState(fraction !== undefined && fraction >= 1 ? { step: "installing", update } : { step: "downloading", update, fraction }),
      );
      setState({ step: "installing", update });
    } catch (error) {
      setState({ step: error instanceof PermissionNeeded ? "permission" : "failed", update });
    }
  }

  const percent = state.step === "downloading" && state.fraction !== undefined ? Math.round(state.fraction * 100) : undefined;

  return (
    <AnimatePresence>
      {state.step !== "idle" && (
        <motion.div
          role="status"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          className="fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] left-4 z-90 rounded-lg border border-white/10 bg-panel p-4 shadow-2xl sm:left-auto sm:w-80"
        >
          <p className="font-bold">
            {state.step === "failed" ? "La mise à jour a échoué" : `VegaTV ${state.update.version} est disponible`}
          </p>
          <p className="mt-1 text-sm text-white/60">
            {state.step === "available" && `Vous utilisez la version ${state.update.currentVersion}.`}
            {state.step === "downloading" && `Téléchargement… ${percent !== undefined ? `${percent} %` : ""}`}
            {state.step === "installing" && "Installation : VegaTV va redémarrer."}
            {state.step === "permission" && "Autorisez VegaTV à installer des applications, puis revenez et appuyez sur Installer."}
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

          {(state.step === "available" || state.step === "failed" || state.step === "permission") && (
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                autoFocus={isTV}
                onClick={() => void install(state.update)}
                className="rounded bg-white px-4 py-2 text-sm font-bold text-black hover:bg-white/80"
              >
                {state.step === "failed" ? "Réessayer" : state.step === "permission" ? "Installer" : "Mettre à jour"}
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
