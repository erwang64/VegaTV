import { useState } from "react";
import type { Item } from "../lib/catalog";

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

export function Card({ item, onOpen }: { item: Item; onOpen: (item: Item) => void }) {
  const live = item.section === "live";
  return (
    <button type="button" onClick={() => onOpen(item)} title={item.title} className="group block w-full text-left">
      <span
        className={`block overflow-hidden rounded-md bg-panel ring-white/80 transition duration-200 group-hover:scale-105 group-hover:ring-2 ${live ? "aspect-video" : "aspect-2/3"}`}
      >
        <Artwork src={item.image} title={item.title} fit={live ? "contain" : "cover"} />
      </span>
      <span className="mt-2 block truncate text-sm text-white/55 group-hover:text-white">{item.title}</span>
    </button>
  );
}
