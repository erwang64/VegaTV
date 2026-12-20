import type { Catalog, Item } from "./catalog";
import { plain } from "./search";

export interface Country {
  code: string;
  name: string;
  /** Étiquettes des catégories à mettre en avant, les plus proches d'abord. */
  tags: string[];
}

export const COUNTRIES: Country[] = [
  { code: "FR", name: "France", tags: ["FR"] },
  { code: "BE", name: "Belgique", tags: ["BE", "FR"] },
  { code: "CH", name: "Suisse", tags: ["CH", "FR", "DE"] },
  { code: "LU", name: "Luxembourg", tags: ["LU", "FR", "DE"] },
  { code: "CA", name: "Canada", tags: ["CA", "QC", "FR", "EN"] },
  { code: "MA", name: "Maroc", tags: ["MA", "AR", "FR"] },
  { code: "DZ", name: "Algérie", tags: ["DZ", "AR", "FR"] },
  { code: "TN", name: "Tunisie", tags: ["TN", "AR", "FR"] },
  { code: "GB", name: "Royaume-Uni", tags: ["UK", "GB", "EN"] },
  { code: "US", name: "États-Unis", tags: ["US", "EN"] },
  { code: "ES", name: "Espagne", tags: ["ES"] },
  { code: "PT", name: "Portugal", tags: ["PT"] },
  { code: "IT", name: "Italie", tags: ["IT"] },
  { code: "DE", name: "Allemagne", tags: ["DE"] },
  { code: "NL", name: "Pays-Bas", tags: ["NL"] },
  { code: "PL", name: "Pologne", tags: ["PL"] },
  { code: "SE", name: "Suède", tags: ["SE"] },
  { code: "GR", name: "Grèce", tags: ["GR"] },
  { code: "TR", name: "Turquie", tags: ["TR"] },
];

/** Certaines catégories (les séries surtout) écrivent le pays en toutes lettres. */
const WORDS: Record<string, string> = {
  FRANCE: "FR",
  FRENCH: "FR",
  BELGIUM: "BE",
  BELGIQUE: "BE",
  SWITZERLAND: "CH",
  SUISSE: "CH",
  CANADA: "CA",
  QUEBEC: "QC",
  MOROCCO: "MA",
  MAROC: "MA",
  ALGERIA: "DZ",
  ALGERIE: "DZ",
  TUNISIA: "TN",
  TUNISIE: "TN",
  ARABIC: "AR",
  ENGLISH: "EN",
  SPAIN: "ES",
  PORTUGAL: "PT",
  ITALY: "IT",
  GERMANY: "DE",
  NETHERLANDS: "NL",
  POLAND: "PL",
  SWEDEN: "SE",
  GREECE: "GR",
  TURKEY: "TR",
};

/** « FR - Action », « FR| SPORT » ou « FRANCE NETFLIX » donnent « FR ». */
export function categoryTag(name: string): string {
  const text = plain(name).toUpperCase().replace(/^[^A-Z0-9]+/, "");
  const prefix = /^([A-Z]{2,3})\s*[|\-:\]]/.exec(text);
  if (prefix) return prefix[1];
  return WORDS[/^[A-Z]*/.exec(text)![0]] ?? "";
}

export interface LocalCatalog extends Catalog {
  /** Les contenus du pays ; tout le catalogue si le fournisseur n'en a pas. */
  local: Item[];
}

/** Place les catégories et les titres du pays en premier, sans rien retirer. */
export function localize(catalog: Catalog, code: string): LocalCatalog {
  const tags = COUNTRIES.find((c) => c.code === code)?.tags ?? [];
  const rank = (name: string) => {
    const index = tags.indexOf(categoryTag(name));
    return index < 0 ? tags.length : index;
  };
  const ranks = new Map(catalog.categories.map((c) => [c.id, rank(c.name)]));
  const local: Item[] = [];
  const others: Item[] = [];
  for (const item of catalog.items) {
    ((ranks.get(item.categoryId) ?? tags.length) < tags.length ? local : others).push(item);
  }
  return {
    categories: [...catalog.categories].sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)!),
    items: local.length ? [...local, ...others] : catalog.items,
    local: local.length ? local : catalog.items,
  };
}

/** Le pays annoncé par l'appareil, proposé par défaut. */
export function deviceCountry(languages: readonly string[]): string {
  const regions = languages.map((language) => language.split("-")[1]?.toUpperCase());
  return regions.find((region) => COUNTRIES.some((c) => c.code === region)) ?? "";
}
