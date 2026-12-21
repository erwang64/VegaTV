import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { filterByQuery } from "../lib/search";

export interface Option {
  value: string;
  label: string;
  count?: number;
}

/** Liste déroulante avec recherche intégrée. */
export function Combobox({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Option[];
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const found = filterByQuery(options, query, (o) => o.label);
  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    list.current?.children[cursor]?.scrollIntoView({ block: "nearest" });
  }, [cursor, open]);

  function show() {
    setQuery("");
    setCursor(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  }

  function choose(option: Option) {
    setOpen(false);
    onChange(option.value);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowDown") setCursor(Math.min(cursor + 1, found.length - 1));
    else if (event.key === "ArrowUp") setCursor(Math.max(cursor - 1, 0));
    else if (event.key === "Enter" && found[cursor]) choose(found[cursor]);
    else if (event.key === "Escape") {
      event.stopPropagation(); // ne pas fermer aussi la fiche en dessous
      setOpen(false);
    } else return;
    event.preventDefault();
  }

  return (
    <div className="relative max-w-full">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
        className="flex max-w-full items-center gap-3 rounded border border-white/30 bg-night px-3 py-2 text-sm font-bold hover:border-white"
      >
        <span className="truncate">{selected?.label ?? label}</span>
        <span aria-hidden>▾</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div data-own-arrows className="absolute left-0 z-20 mt-1 w-80 max-w-[85vw] rounded border border-white/20 bg-panel shadow-2xl">
            <input
              autoFocus
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setCursor(0);
              }}
              onKeyDown={onKeyDown}
              placeholder={`Chercher : ${label.toLowerCase()}`}
              aria-label={`Chercher : ${label.toLowerCase()}`}
              className="w-full border-b border-white/15 bg-transparent px-3 py-2.5 text-sm select-text outline-none"
            />
            <ul ref={list} role="listbox" aria-label={label} className="max-h-80 overflow-y-auto py-1 text-sm">
              {found.map((option, index) => (
                <li key={option.value} role="option" aria-selected={option.value === value}>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => choose(option)}
                    onMouseMove={() => setCursor(index)}
                    className={`flex w-full justify-between gap-3 px-3 py-2 text-left ${index === cursor ? "bg-white/15" : ""} ${option.value === value ? "font-bold text-vega" : ""}`}
                  >
                    <span className="truncate">{option.label}</span>
                    {option.count !== undefined && <span className="text-white/40">{option.count}</span>}
                  </button>
                </li>
              ))}
              {found.length === 0 && <li className="px-3 py-2 text-white/50">Aucun résultat</li>}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
