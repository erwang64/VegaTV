import type { OnProgress } from "./download";
import { request, type Section, type XtreamCredentials } from "./xtream";

export interface Item {
  section: Section;
  id: number;
  title: string;
  image: string;
  categoryId: string;
  /** Note sur 10, 0 si inconnue */
  rating: number;
  added: number;
  ext: string;
}

export interface Category {
  id: string;
  name: string;
}

export interface Catalog {
  categories: Category[];
  items: Item[];
}

export interface Episode {
  id: number;
  season: number;
  number: number;
  title: string;
  ext: string;
  image: string;
  plot: string;
}

export interface Details {
  plot: string;
  backdrop: string;
  genre: string;
  year: string;
  ext: string;
  episodes: Episode[];
}

type Raw = Record<string, unknown>;

const object = (value: unknown): Raw => (value && typeof value === "object" ? (value as Raw) : {});
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(object) : []);
const text = (value: unknown): string => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
const first = (value: unknown): string => text(Array.isArray(value) ? value[0] : value);
const extension = (value: unknown): string => text(value).toLowerCase() || "mp4";

export function parseItems(section: Section, data: unknown): Item[] {
  return list(data).flatMap((raw) => {
    const id = Number(section === "series" ? raw.series_id : raw.stream_id);
    const title = text(raw.name);
    if (!id || !title) return [];
    return {
      section,
      id,
      title,
      image: text(section === "series" ? raw.cover : raw.stream_icon),
      categoryId: text(raw.category_id),
      rating: Number(raw.rating) || 0,
      added: Number(section === "series" ? raw.last_modified : raw.added) || 0,
      ext: section === "live" ? "ts" : extension(raw.container_extension),
    };
  });
}

export function parseDetails(data: unknown): Details {
  const root = object(data);
  const info = object(root.info);
  // "episodes" est un objet { saison: [...] } ou un tableau de tableaux selon le serveur.
  const episodes = Object.entries(object(root.episodes)).flatMap(([season, entries]) =>
    list(entries).flatMap((raw) => {
      const id = Number(raw.id);
      if (!id) return [];
      const meta = object(raw.info);
      return {
        id,
        season: Number(raw.season ?? season),
        number: Number(raw.episode_num) || 0,
        title: text(raw.title),
        ext: extension(raw.container_extension),
        image: text(meta.movie_image),
        plot: text(meta.plot),
      };
    }),
  );
  return {
    plot: text(info.plot) || text(info.description),
    backdrop: first(info.backdrop_path),
    genre: text(info.genre),
    year: (text(info.releasedate) || text(info.releaseDate) || text(info.release_date)).slice(0, 4),
    ext: extension(object(root.movie_data).container_extension),
    episodes: episodes.sort((a, b) => a.season - b.season || a.number - b.number),
  };
}

const ENDPOINTS: Record<Section, string> = {
  live: "get_live_streams",
  vod: "get_vod_streams",
  series: "get_series",
};

export async function loadCatalog(
  creds: XtreamCredentials,
  section: Section,
  onProgress?: OnProgress,
): Promise<Catalog> {
  const categories = await request(creds, { action: `get_${section}_categories` });
  const items = await request(creds, { action: ENDPOINTS[section] }, onProgress);
  if (!Array.isArray(categories) || !Array.isArray(items)) throw new Error("Catalogue invalide.");
  return {
    categories: list(categories).map((c) => ({ id: text(c.category_id), name: text(c.category_name) })),
    items: parseItems(section, items),
  };
}

export async function loadDetails(creds: XtreamCredentials, item: Item): Promise<Details> {
  const params: Record<string, string> =
    item.section === "series"
      ? { action: "get_series_info", series_id: String(item.id) }
      : { action: "get_vod_info", vod_id: String(item.id) };
  return parseDetails(await request(creds, params));
}
