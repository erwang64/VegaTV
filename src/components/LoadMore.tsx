import { useEffect, useRef } from "react";

/** Déclenche le chargement de la suite quand on approche du bas de la page. */
export function LoadMore({ onVisible }: { onVisible: () => void }) {
  const marker = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && onVisible(), {
      rootMargin: "600px",
    });
    observer.observe(marker.current!);
    return () => observer.disconnect();
  });
  return <div ref={marker} className="h-1" />;
}
