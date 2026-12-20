import type { Section } from "../lib/xtream";
import { Brand } from "./ui";

export interface Sync {
  /** Nombre d'éléments des sections terminées. */
  done: Partial<Record<Section, number>>;
  current: Section;
  received: number;
  total?: number;
}

// Poids approximatifs : les films sont de loin la liste la plus lourde.
const STEPS: { section: Section; label: string; weight: number }[] = [
  { section: "vod", label: "Films", weight: 0.5 },
  { section: "series", label: "Séries", weight: 0.35 },
  { section: "live", label: "Chaînes en direct", weight: 0.15 },
];

/** Sans taille annoncée par le serveur, la barre avance de moins en moins vite sans atteindre la fin. */
export function percent(sync: Sync): number {
  const fraction = sync.total ? Math.min(sync.received / sync.total, 1) : 0.95 * (1 - Math.exp(-sync.received / 30e6));
  const value = STEPS.reduce(
    (sum, step) =>
      sum + step.weight * (sync.done[step.section] !== undefined ? 1 : step.section === sync.current ? fraction : 0),
    0,
  );
  return Math.round(value * 100);
}

const megabytes = (bytes: number) => `${(bytes / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} Mo`;

export function SyncScreen({ sync }: { sync: Sync }) {
  const value = percent(sync);
  return (
    <main className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-8 overflow-y-auto bg-night p-6">
      <div className="relative flex size-40 items-center justify-center">
        <span className="absolute inset-0 animate-spin rounded-full border-4 border-white/5 border-t-vega [animation-duration:1.6s]" />
        <span className="absolute inset-4 animate-ping rounded-full bg-vega/10 [animation-duration:2.4s]" />
        <span className="text-4xl font-black tabular-nums">{value}%</span>
      </div>
      <div className="text-center">
        <h1 className="text-3xl font-bold">Téléchargement de votre playlist</h1>
        <p className="mt-2 text-white/50">Une seule fois : elle reste ensuite sur cet appareil.</p>
      </div>
      <div
        role="progressbar"
        aria-label="Téléchargement de la playlist"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-white/10"
      >
        <div className="h-full bg-vega transition-[width] duration-300" style={{ width: `${value}%` }} />
      </div>
      <ul className="flex w-full max-w-md flex-col gap-3">
        {STEPS.map((step) => {
          const count = sync.done[step.section];
          const active = count === undefined && step.section === sync.current;
          return (
            <li key={step.section} className={`flex items-center gap-3 ${count === undefined && !active ? "text-white/30" : ""}`}>
              <span className="flex size-5 items-center justify-center">
                {count !== undefined ? (
                  <span className="text-vega">✓</span>
                ) : (
                  <span className={`size-2 rounded-full ${active ? "animate-pulse bg-vega" : "bg-white/20"}`} />
                )}
              </span>
              <span className="font-semibold">{step.label}</span>
              <span className="ml-auto text-sm tabular-nums text-white/50">
                {count !== undefined ? count.toLocaleString("fr-FR") : active ? megabytes(sync.received) : ""}
              </span>
            </li>
          );
        })}
      </ul>
      <Brand />
    </main>
  );
}
