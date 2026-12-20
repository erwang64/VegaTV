import { createContext, useContext } from "react";
import type { Item } from "../lib/catalog";

export const favoriteKey = (item: Pick<Item, "section" | "id">) => `${item.section}:${item.id}`;

export const Favorites = createContext<{ has: (item: Item) => boolean; toggle: (item: Item) => void }>({
  has: () => false,
  toggle: () => {},
});

export function FavoriteButton({ item, className = "" }: { item: Item; className?: string }) {
  const { has, toggle } = useContext(Favorites);
  const active = has(item);
  const label = active ? "Retirer des favoris" : "Ajouter aux favoris";
  return (
    <button
      type="button"
      onClick={() => toggle(item)}
      aria-pressed={active}
      aria-label={`${label} : ${item.title}`}
      title={label}
      className={`flex size-9 shrink-0 items-center justify-center rounded-full bg-night/75 backdrop-blur hover:bg-night ${className}`}
    >
      <svg viewBox="0 0 24 24" aria-hidden className={`size-5 stroke-2 ${active ? "fill-vega stroke-vega" : "fill-none stroke-white"}`}>
        <path d="M12 20s-7.5-4.6-9.2-9.3C1.7 7.6 3.6 4.5 6.8 4.5c2 0 3.9 1.2 5.2 3 1.300-1.8 3.2-3 5.2-3 3.2 0 5.100 3.100 4 6.2C19.5 15.4 12 20 12 20z" />
      </svg>
    </button>
  );
}
