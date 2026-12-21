import { useState } from "react";
import type { Item } from "../lib/catalog";
import { FavoriteButton } from "./Favorites";

export function Artwork({ src, title, fit = "cover" }: { src: string; title: string; fit?: "cover" | "contain" }) {
  const [failed, setFailed] = useState("");
  if (!src || failed === src) {
    return (
      <span className="flex size-full items-center justify-center p-3 text-center text-sm font-semibold text-white/60">
        {title}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(src)}
      className={`size-full ${fit === "cover" ? "object-cover" : "object-contain p-5"}`}
    />
  );
}

export function Card({
  item,
  onOpen,
  progress,
  subtitle,
}: {
  item: Item;
  onOpen: (item: Item) => void;
  /** Part déjà regardée, de 0 à 1. */
  progress?: number;
  subtitle?: string;
}) {
  const live = item.section === "live";
  return (
    <div className="group relative">
      <button type="button" onClick={() => onOpen(item)} title={item.title} className="block w-full text-left focus-visible:outline-none">
      <span
        className={`block overflow-hidden rounded-md bg-panel ring-white/80 transition duration-200 group-hover:scale-105 group-hover:ring-2 group-has-[button:focus-visible]:scale-105 group-has-[button:focus-visible]:ring-4 group-has-[button:focus-visible]:ring-vega ${live ? "aspect-video" : "aspect-2/3"}`}
      >
        <Artwork src={item.image} title={item.title} fit={live ? "contain" : "cover"} />
      </span>
      {progress !== undefined && (
        <span aria-label={`${Math.round(progress * 100)} % regardé`} className="mt-1.5 block h-1 overflow-hidden rounded-full bg-white/20">
          <span className="block h-full bg-vega" style={{ width: `${Math.max(3, progress * 100)}%` }} />
        </span>
      )}
      <span className="mt-2 block truncate text-sm text-white/55 group-hover:text-white">{item.title}</span>
      {subtitle && <span className="block truncate text-xs text-white/40">{subtitle}</span>}
      </button>
      {/* Toujours visible si favori ou sur écran tactile, sinon au survol. */}
      <FavoriteButton
        item={item}
        className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-pressed:opacity-100"
      />
    </div>
  );
}
