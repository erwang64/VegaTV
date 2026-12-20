import { useState } from "react";
import { Button, Page } from "../components/ui";
import { COUNTRIES, deviceCountry } from "../lib/country";
import { filterByQuery } from "../lib/search";

export function CountryScreen({
  value,
  onSave,
  onCancel,
}: {
  value?: string;
  onSave: (country: string) => void;
  onCancel?: () => void;
}) {
  const [selected, setSelected] = useState(value ?? deviceCountry(navigator.languages));
  const [query, setQuery] = useState("");
  const found = filterByQuery(COUNTRIES, query, (c) => c.name);

  return (
    <Page>
      <div className="flex w-full max-w-2xl flex-col items-center gap-6">
        <h1 className="text-center text-3xl font-bold">D'où regardez-vous ?</h1>
        <p className="text-center text-white/60">L'accueil et les catégories de votre pays s'afficheront en premier.</p>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Chercher un pays"
          aria-label="Chercher un pays"
          autoFocus
          className="w-full max-w-sm rounded border border-white/20 bg-panel px-4 py-3 select-text focus:border-white"
        />
        <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-4">
          {found.map((country) => (
            <button
              key={country.code}
              type="button"
              aria-pressed={selected === country.code}
              onClick={() => setSelected(country.code)}
              className="rounded-lg border-2 border-white/15 bg-panel px-3 py-4 font-bold hover:border-white/60 aria-pressed:border-white aria-pressed:bg-white/15"
            >
              {country.name}
            </button>
          ))}
        </div>
        <Button className="w-full max-w-sm" disabled={!selected} onClick={() => onSave(selected)}>
          Continuer
        </Button>
        <Button variant="ghost" onClick={() => onSave("")}>
          Tous les pays
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
        )}
      </div>
    </Page>
  );
}
