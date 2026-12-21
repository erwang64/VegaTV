import { useRef } from "react";
import type { Item } from "../lib/catalog";
import { Card } from "./Card";

export function Rail({
  title,
  items,
  onOpen,
  onSeeAll,
  ranked = false,
  details,
}: {
  title: string;
  items: Item[];
  onOpen: (item: Item) => void;
  onSeeAll?: () => void;
  ranked?: boolean;
  /** Progression et sous-titre affichés sous une carte. */
  details?: (item: Item) => { progress?: number; subtitle?: string } | undefined;
}) {
  const scroller = useRef<HTMLUListElement>(null);
  if (items.length === 0) return null;
  const scroll = (direction: number) =>
    scroller.current?.scrollBy({ left: direction * scroller.current.clientWidth * 0.85, behavior: "smooth" });
  const width = items[0].section === "live" ? "w-48 sm:w-64" : "w-32 sm:w-44";

  return (
    <section className="group/rail">
      <div className="flex items-baseline gap-4 px-4 sm:px-12">
        <h2 className="text-lg font-bold sm:text-xl">{title}</h2>
        {onSeeAll && (
          <button type="button" onClick={onSeeAll} className="text-sm font-semibold text-vega hover:underline">
            Tout voir
          </button>
        )}
      </div>
      <div className="relative">
        <ul ref={scroller} className="scrollbar-none flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 py-3 sm:scroll-px-12 sm:px-12">
          {items.map((item, index) => (
            <li key={`${item.section}-${item.id}`} className="flex shrink-0 snap-start items-end">
              {ranked && (
                <span
                  aria-hidden
                  className="-mr-3 pb-6 text-8xl leading-none font-black text-night [-webkit-text-stroke:2px_rgb(255_255_255/0.45)] sm:text-9xl"
                >
                  {index + 1}
                </span>
              )}
              <div className={`relative ${width}`}>
                <Card item={item} onOpen={onOpen} {...details?.(item)} />
              </div>
            </li>
          ))}
        </ul>
        {[-1, 1].map((direction) => (
          <button
            key={direction}
            type="button"
            tabIndex={-1}
            aria-label={direction < 0 ? "Précédent" : "Suivant"}
            onClick={() => scroll(direction)}
            className={`absolute inset-y-3 hidden w-12 items-center justify-center bg-night/70 text-4xl opacity-0 transition group-hover/rail:opacity-100 sm:flex [@media(hover:none)]:hidden ${direction < 0 ? "left-0" : "right-0"}`}
          >
            {direction < 0 ? "‹" : "›"}
          </button>
        ))}
      </div>
    </section>
  );
}
