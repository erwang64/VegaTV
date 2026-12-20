import { useEffect, useState } from "react";
import { loadDetails, type Details, type Episode, type Item } from "../lib/catalog";
import type { StreamKind, XtreamCredentials } from "../lib/xtream";
import { Artwork } from "./Card";
import { Combobox } from "./Combobox";
import { FavoriteButton } from "./Favorites";
import { Button, PlayIcon } from "./ui";

export interface Playback {
  kind: StreamKind;
  id: number;
  ext: string;
  title: string;
  /** Ce qu'on met en favori : la chaîne, le film ou la série de l'épisode. */
  item: Item;
}

export function DetailModal({
  item,
  creds,
  onClose,
  onPlay,
}: {
  item: Item;
  creds: XtreamCredentials;
  onClose: () => void;
  onPlay: (playback: Playback) => void;
}) {
  const [details, setDetails] = useState<Details>();
  const [error, setError] = useState("");
  const [season, setSeason] = useState<number>();

  useEffect(() => {
    let cancelled = false;
    loadDetails(creds, item).then(
      (value) => !cancelled && setDetails(value),
      (e: Error) => !cancelled && setError(e.message),
    );
    return () => {
      cancelled = true;
    };
  }, [creds, item]);

  const seasons = [...new Set(details?.episodes.map((e) => e.season))];
  const current = season ?? seasons[0];
  const playEpisode = (e: Episode) =>
    onPlay({ kind: "series", item, id: e.id, ext: e.ext, title: `${item.title} · S${e.season} É${e.number}` });

  return (
    <div className="fixed inset-0 z-40 overflow-y-auto bg-black/75 p-3 sm:p-10" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={item.title}
        onClick={(e) => e.stopPropagation()}
        className="relative mx-auto max-w-3xl overflow-hidden rounded-lg bg-panel shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="absolute top-3 right-3 z-10 size-9 rounded-full bg-night/80 text-xl"
        >
          ×
        </button>
        <div className="relative aspect-video bg-night">
          {details?.backdrop ? (
            <Artwork src={details.backdrop} title="" />
          ) : (
            <div className="ml-auto aspect-2/3 h-full">
              <Artwork src={item.image} title="" />
            </div>
          )}
          <div className="absolute inset-0 bg-linear-to-t from-panel to-transparent to-60%" />
          <div className="absolute inset-x-0 bottom-0 flex flex-col items-start gap-3 px-6 pb-2 sm:px-10">
            <h2 className="text-3xl font-black sm:text-4xl">{item.title}</h2>
            <div className="flex gap-3">
            {item.section === "vod" && (
              <Button onClick={() => onPlay({ kind: "movie", item, id: item.id, ext: details?.ext ?? item.ext, title: item.title })}>
                <PlayIcon /> Lecture
              </Button>
            )}
            {details && details.episodes.length > 0 && (
              <Button onClick={() => playEpisode(details.episodes[0])}>
                <PlayIcon /> Lecture
              </Button>
            )}
              <FavoriteButton item={item} className="size-11" />
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-4 p-6 sm:px-10">
          <p className="flex flex-wrap gap-3 text-sm font-semibold text-white/60">
            {item.rating > 0 && <span>★ {item.rating.toFixed(1)}</span>}
            {details?.year && <span>{details.year}</span>}
            {details?.genre && <span>{details.genre}</span>}
          </p>
          {error && <p role="alert" className="text-red-400">{error}</p>}
          {!details && !error && <p className="text-white/50">Chargement…</p>}
          {details?.plot && <p className="text-white/85 select-text">{details.plot}</p>}

          {item.section === "series" && details && (
            <>
              <div className="mt-2 flex items-center justify-between gap-3">
                <h3 className="text-xl font-bold">Épisodes</h3>
                {seasons.length > 1 && (
                  <Combobox
                    label="Saison"
                    value={String(current)}
                    onChange={(value) => setSeason(Number(value))}
                    options={seasons.map((value) => ({ value: String(value), label: `Saison ${value}` }))}
                  />
                )}
              </div>
              {details.episodes.length === 0 && <p className="text-white/50">Aucun épisode disponible.</p>}
              <ul className="divide-y divide-white/10">
                {details.episodes
                  .filter((e) => e.season === current)
                  .map((episode) => (
                    <li key={episode.id}>
                      <button type="button" onClick={() => playEpisode(episode)} className="flex w-full items-center gap-4 px-1 py-3 text-left hover:bg-white/5">
                        <span className="w-6 text-center text-lg text-white/50">{episode.number}</span>
                        <span className="aspect-video w-28 shrink-0 overflow-hidden rounded bg-night">
                          <Artwork src={episode.image} title="" />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate font-semibold">{episode.title || `Épisode ${episode.number}`}</span>
                          <span className="line-clamp-2 text-sm text-white/50">{episode.plot}</span>
                        </span>
                      </button>
                    </li>
                  ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
