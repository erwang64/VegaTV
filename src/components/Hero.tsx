import { useEffect, useState } from "react";
import { loadDetails, type Details, type Item } from "../lib/catalog";
import type { XtreamCredentials } from "../lib/xtream";
import { FavoriteButton } from "./Favorites";
import { Button, PlayIcon } from "./ui";

export function Hero({
  item,
  creds,
  onPlay,
  onInfo,
}: {
  item: Item;
  creds: XtreamCredentials;
  onPlay: (item: Item, ext: string) => void;
  onInfo: (item: Item) => void;
}) {
  const [details, setDetails] = useState<Details>();

  useEffect(() => {
    let cancelled = false;
    setDetails(undefined);
    loadDetails(creds, item).then(
      (value) => !cancelled && setDetails(value),
      () => {}, // l'affiche reste utilisable sans description
    );
    return () => {
      cancelled = true;
    };
  }, [creds, item]);

  return (
    <section className="relative flex h-[70vh] min-h-96 items-end overflow-hidden">
      {details?.backdrop ? (
        <img src={details.backdrop} alt="" referrerPolicy="no-referrer" className="absolute inset-0 size-full object-cover object-top" />
      ) : (
        item.image && (
          <img src={item.image} alt="" referrerPolicy="no-referrer" className="absolute top-0 right-0 h-full w-full object-cover object-top sm:w-1/2" />
        )
      )}
      <div className="absolute inset-0 bg-linear-to-r from-night via-night/60 via-40% to-transparent" />
      <div className="absolute inset-0 bg-linear-to-t from-night to-transparent to-45%" />
      <div className="relative flex max-w-2xl flex-col gap-4 px-4 pb-10 sm:px-12">
        <h1 className="text-4xl leading-tight font-black text-balance sm:text-6xl">{item.title}</h1>
        <p className="flex gap-3 text-sm font-semibold text-white/70">
          {item.rating > 0 && <span>★ {item.rating.toFixed(1)}</span>}
          {details?.year && <span>{details.year}</span>}
          {details?.genre && <span className="truncate">{details.genre}</span>}
        </p>
        {details?.plot && <p className="line-clamp-3 max-w-xl text-white/85">{details.plot}</p>}
        <div className="flex flex-wrap gap-3">
          {item.section === "vod" && (
            <Button onClick={() => onPlay(item, details?.ext ?? item.ext)}>
              <PlayIcon /> Lecture
            </Button>
          )}
          <Button variant="secondary" onClick={() => onInfo(item)}>
            {item.section === "series" ? "Voir les épisodes" : "Plus d'infos"}
          </Button>
          <FavoriteButton item={item} className="size-11" />
        </div>
      </div>
    </section>
  );
}
