import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Card } from "../components/Card";
import { Combobox } from "../components/Combobox";
import { DetailModal, type Playback } from "../components/DetailModal";
import { favoriteKey, Favorites } from "../components/Favorites";
import { Hero } from "../components/Hero";
import { LoadMore } from "../components/LoadMore";
import { Rail } from "../components/Rail";
import { percent, SyncScreen, type Sync } from "../components/SyncProgress";
import { Avatar, Brand, Button } from "../components/ui";
import { readCache, writeCache } from "../lib/cache";
import { loadCatalog, type Catalog, type Item } from "../lib/catalog";
import { COUNTRIES, localize, type LocalCatalog } from "../lib/country";
import { entryKey, loadHistory, progress, record, resumePosition, saveHistory, type HistoryEntry } from "../lib/history";
import type { Profile } from "../lib/profiles";
import { filterByQuery, plain } from "../lib/search";
import { authenticate, type AccountInfo, type Section, type XtreamCredentials } from "../lib/xtream";

// mpegts.js est lourd : on ne le charge qu'au premier lancement d'une vidéo.
const Player = lazy(() => import("../components/Player"));

const SECTIONS: { section: Section; hash: string; label: string; tile: string }[] = [
  { section: "live", hash: "#/live", label: "TV en direct", tile: "LIVE" },
  { section: "vod", hash: "#/films", label: "Films", tile: "FILMS" },
  { section: "series", hash: "#/series", label: "Séries", tile: "SÉRIES" },
];

const FAVORITES_HASH = "#/favoris";

type Catalogs = Partial<Record<Section, LocalCatalog>>;

function useHash() {
  return useSyncExternalStore(
    (notify) => {
      window.addEventListener("hashchange", notify);
      return () => window.removeEventListener("hashchange", notify);
    },
    () => window.location.hash,
  );
}

const newest = (items: Item[]) => [...items].sort((a, b) => b.added - a.added);

function byCategory(catalog: Catalog) {
  const groups = new Map<string, Item[]>();
  for (const item of catalog.items) {
    const group = groups.get(item.categoryId);
    if (group) group.push(item);
    else groups.set(item.categoryId, [item]);
  }
  return catalog.categories.flatMap((category) => {
    const items = groups.get(category.id);
    return items ? [{ ...category, items }] : [];
  });
}

export function Browse({
  profile,
  creds,
  onSwitchProfile,
  onPlaylists,
  onCountry,
  onChange,
}: {
  profile: Profile;
  creds: XtreamCredentials;
  onSwitchProfile: () => void;
  onPlaylists: () => void;
  onCountry: () => void;
  onChange: (changes: Partial<Profile>) => void;
}) {
  const hash = useHash();
  const page = SECTIONS.find((s) => s.hash === hash)?.section;
  const [raw, setCatalogs] = useState<Partial<Record<Section, Catalog>>>({});
  const country = profile.country ?? "";
  const catalogs = useMemo<Catalogs>(
    () => Object.fromEntries(Object.entries(raw).map(([section, catalog]) => [section, localize(catalog, country)])),
    [raw, country],
  );
  const favorites = useMemo(() => {
    const keys = profile.favorites ?? [];
    const set = new Set(keys);
    return {
      keys,
      has: (item: Item) => set.has(favoriteKey(item)),
      toggle: (item: Item) => {
        const key = favoriteKey(item);
        onChange({ favorites: set.has(key) ? keys.filter((k) => k !== key) : [key, ...keys] });
      },
    };
  }, [profile.favorites, onChange]);
  // Les favoris retirés de la playlist par le fournisseur sont simplement ignorés.
  const favoriteItems = useMemo(() => {
    const byKey = new Map<string, Item>();
    const wanted = new Set(profile.favorites);
    for (const catalog of Object.values(catalogs)) {
      for (const item of catalog.items) if (wanted.has(favoriteKey(item))) byKey.set(favoriteKey(item), item);
    }
    return (profile.favorites ?? []).flatMap((key) => byKey.get(key) ?? []);
  }, [catalogs, profile.favorites]);
  const [account, setAccount] = useState<AccountInfo>();
  const [error, setError] = useState("");
  // Incrémenté par « Réessayer » et « Actualiser la playlist ».
  const [reload, setReload] = useState({ count: 0, force: false });
  const [updatedAt, setUpdatedAt] = useState<number>();
  // Défini pendant le téléchargement de la playlist.
  const [sync, setSync] = useState<Sync>();
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState("");
  // La catégorie est liée à sa page : changer de page l'oublie.
  const [category, setCategory] = useState({ hash: "", id: "" });
  const [selected, setSelected] = useState<Item>();
  const [playback, setPlayback] = useState<Playback>();
  // Historique de lecture du profil, gardé dans un fichier sur l'appareil.
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const historyRef = useRef<HistoryEntry[] | undefined>(undefined);
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setError("");
    async function load() {
      const cached = await readCache(creds);
      if (cancelled) return;
      setLoaded(true);
      if (cached) {
        setCatalogs(cached.catalogs);
        setUpdatedAt(cached.updatedAt);
      }
      try {
        const info = await authenticate(creds);
        if (cancelled) return;
        setAccount(info);
        // La playlist n'est téléchargée qu'une fois, puis sur demande.
        if (cached && !reload.force) return;
        const fresh = {} as Record<Section, Catalog>;
        // L'un après l'autre : beaucoup de fournisseurs limitent les connexions simultanées.
        const done: Sync["done"] = {};
        for (const section of ["vod", "series", "live"] as const) {
          setSync({ done: { ...done }, current: section, received: 0 });
          fresh[section] = await loadCatalog(creds, section, (received, total) => {
            if (!cancelled) setSync({ done: { ...done }, current: section, received, total });
          });
          if (cancelled) return;
          done[section] = fresh[section].items.length;
        }
        setSync({ done, current: "live", received: 0 });
        setCatalogs(fresh);
        setUpdatedAt(Date.now());
        await writeCache(creds, { catalogs: fresh, updatedAt: Date.now() });
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setSync(undefined);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [creds, reload]);

  useEffect(() => {
    let cancelled = false;
    historyRef.current = undefined;
    setHistory([]);
    loadHistory(creds, profile.id).then((entries) => {
      // Une lecture enregistrée entre-temps a déjà la liste à jour.
      if (cancelled || historyRef.current) return;
      historyRef.current = entries;
      setHistory(entries);
    });
    return () => {
      cancelled = true;
    };
  }, [creds, profile.id]);

  const onProgress = useCallback(
    (watched: Playback, position: number, duration: number) => {
      const next = record(historyRef.current ?? [], watched, position, duration);
      historyRef.current = next;
      setHistory(next);
      void saveHistory(creds, profile.id, next);
    },
    [creds, profile.id],
  );

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Changer de page (y compris avec « Précédent ») ferme ce qui est ouvert.
  useEffect(() => {
    setSelected(undefined);
    setPlayback(undefined);
    setQuery("");
    window.scrollTo(0, 0);
  }, [hash]);

  useEffect(() => {
    // Échap, ou Retour sur Android : ferme ce qui est ouvert, du plus haut au plus bas.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.fullscreenElement) return;
      if (playback) setPlayback(undefined);
      else if (selected) setSelected(undefined);
      else if (menu) setMenu(false);
      else if (query) setQuery("");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playback, selected, menu, query]);

  // La frappe reste fluide même avec des centaines de milliers de titres.
  const deferredQuery = useDeferredValue(query.trim());

  const open = (item: Item) =>
    item.section === "live"
      ? setPlayback({ kind: "live", item, id: item.id, ext: item.ext, title: item.title })
      : setSelected(item);

  function chooseCategory(section: Section, id: string) {
    const target = SECTIONS.find((s) => s.section === section)!.hash;
    setCategory({ hash: target, id });
    setQuery("");
    window.location.hash = target;
    window.scrollTo(0, 0);
  }

  // Premier téléchargement : tout l'écran montre l'avancement.
  if (sync && !updatedAt) return <SyncScreen sync={sync} />;
  if (!loaded || (!updatedAt && !error)) return <Loading />;

  return (
    <Favorites value={favorites}>
    <div className="min-h-dvh pb-16">
      <header
        className={`fixed inset-x-0 top-0 z-30 flex flex-wrap items-center gap-x-8 gap-y-2 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 transition-colors sm:px-12 ${scrolled ? "bg-night" : "bg-linear-to-b from-night/90 to-transparent"}`}
      >
        <a href="#/" aria-label="Accueil">
          <Brand compact />
        </a>
        <nav className="order-last flex w-full gap-4 overflow-x-auto whitespace-nowrap sm:gap-6 text-sm font-semibold sm:order-none sm:w-auto">
          {[{ hash: "#/", label: "Accueil" }, ...SECTIONS, { hash: FAVORITES_HASH, label: "Favoris" }].map((link) => {
            const active = link.hash === "#/" ? !page && hash !== FAVORITES_HASH : link.hash === hash;
            return (
              <a
                key={link.hash}
                href={link.hash}
                onClick={() => setCategory({ hash: "", id: "" })}
                aria-current={active ? "page" : undefined}
                className={active ? "text-white" : "text-white/55 hover:text-white"}
              >
                {link.label}
              </a>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-4">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher"
            aria-label="Rechercher"
            className="w-40 rounded border border-white/20 bg-night/60 px-3 py-1.5 text-sm select-text focus:border-white sm:w-64"
          />
          <div className="relative">
            <button type="button" onClick={() => setMenu(!menu)} aria-label="Menu du profil" aria-expanded={menu} className="block size-9">
              <Avatar name={profile.name} color={profile.color} />
            </button>
            {menu && (
              <>
                <div className="fixed inset-0" onClick={() => setMenu(false)} />
                <div className="absolute right-0 mt-2 w-64 rounded border border-white/15 bg-panel py-2 text-sm shadow-xl">
                  <p className="px-4 py-2 font-bold">{profile.name}</p>
                  {account && (
                    <p className="border-b border-white/10 px-4 pb-3 text-white/50">
                      {account.expiresAt ? `Abonnement jusqu'au ${account.expiresAt.toLocaleDateString("fr-FR")}` : "Abonnement sans expiration"}
                    </p>
                  )}
                  <button type="button" onClick={onSwitchProfile} className="block w-full px-4 py-2 text-left hover:bg-white/10">
                    Changer de profil
                  </button>
                  <button
                    type="button"
                    disabled={!!sync}
                    onClick={() => {
                      setReload({ count: reload.count + 1, force: true });
                      setMenu(false);
                    }}
                    className="block w-full px-4 py-2 text-left hover:bg-white/10 disabled:opacity-50"
                  >
                    Actualiser la playlist
                    {updatedAt && <span className="block text-white/40">Mise à jour le {new Date(updatedAt).toLocaleDateString("fr-FR")}</span>}
                  </button>
                  <button type="button" onClick={onCountry} className="block w-full px-4 py-2 text-left hover:bg-white/10">
                    Changer de pays
                    <span className="block text-white/40">{COUNTRIES.find((c) => c.code === country)?.name ?? "Tous les pays"}</span>
                  </button>
                  <button type="button" onClick={onPlaylists} className="block w-full px-4 py-2 text-left hover:bg-white/10">
                    Mes playlists
                  </button>
                  <p className="mt-2 border-t border-white/10 px-4 pt-3 text-xs text-white/40">VegaTV version {__APP_VERSION__}</p>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {error && (
        <div role="alert" className="relative z-20 flex flex-wrap items-center gap-4 px-4 pt-32 text-red-300 sm:px-12">
          <span>{error}</span>
          <Button variant="ghost" onClick={() => setReload({ count: reload.count + 1, force: reload.force })}>
            Réessayer
          </Button>
        </div>
      )}

      {sync && updatedAt && (
        <p role="status" className="fixed right-4 bottom-4 z-30 rounded bg-panel px-4 py-2 text-sm tabular-nums shadow-xl">
          Actualisation de la playlist… {percent(sync)}%
        </p>
      )}

      {deferredQuery.length > 1 ? (
        <Search catalogs={catalogs} query={deferredQuery} onOpen={open} />
      ) : hash === FAVORITES_HASH ? (
        <FavoritesPage items={favoriteItems} onOpen={open} />
      ) : page ? (
        catalogs[page] ? (
          <SectionPage
            key={page}
            section={page}
            catalog={catalogs[page]}
            category={category.hash === hash ? category.id : ""}
            onCategory={(id) => chooseCategory(page, id)}
            creds={creds}
            onOpen={open}
            onPlay={setPlayback}
          />
        ) : (
          !error && <Loading />
        )
      ) : (
        <HomePage
          catalogs={catalogs}
          favorites={favoriteItems}
          history={history}
          creds={creds}
          loading={!error}
          onOpen={open}
          onPlay={setPlayback}
          onCategory={chooseCategory}
        />
      )}

      {selected && (
        <DetailModal key={`${selected.section}-${selected.id}`} item={selected} creds={creds} onClose={() => setSelected(undefined)} onPlay={setPlayback} />
      )}
      {playback && (
        <Suspense fallback={<div className="fixed inset-0 z-50 bg-black" />}>
          <Player
            key={`${playback.kind}-${playback.id}`}
            playback={playback}
            creds={creds}
            resumeAt={resumePosition(history, playback)}
            onProgress={onProgress}
            onClose={() => setPlayback(undefined)}
          />
        </Suspense>
      )}
    </div>
    </Favorites>
  );
}

function Loading() {
  return (
    <div role="status" aria-label="Chargement" className="flex h-[70vh] animate-pulse flex-col justify-end gap-4 px-4 pb-10 sm:px-12">
      <div className="h-12 w-2/3 max-w-md rounded bg-panel" />
      <div className="h-4 w-1/2 max-w-sm rounded bg-panel" />
      <div className="flex gap-3 overflow-hidden pt-8">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="aspect-2/3 w-44 shrink-0 rounded-md bg-panel" />
        ))}
      </div>
    </div>
  );
}

function HomePage({
  catalogs,
  favorites,
  history,
  creds,
  loading,
  onOpen,
  onPlay,
  onCategory,
}: {
  catalogs: Catalogs;
  favorites: Item[];
  history: HistoryEntry[];
  creds: XtreamCredentials;
  loading: boolean;
  onOpen: (item: Item) => void;
  onPlay: (playback: Playback) => void;
  onCategory: (section: Section, id: string) => void;
}) {
  const films = useMemo(() => newest(catalogs.vod?.local ?? []), [catalogs.vod]);
  const series = useMemo(() => newest(catalogs.series?.local ?? []), [catalogs.series]);
  const top = useMemo(() => films.filter((i) => i.rating > 0).sort((a, b) => b.rating - a.rating).slice(0, 10), [films]);
  // Les chaînes généralistes du pays d'abord.
  const channels = useMemo(() => {
    if (!catalogs.live) return [];
    const local = new Set(catalogs.live.local.map((i) => i.categoryId));
    const general = (name: string) => (plain(name).includes("general") ? 0 : 1);
    return byCategory(catalogs.live)
      .filter((g) => local.has(g.id))
      .sort((a, b) => general(a.name) - general(b.name))
      .slice(0, 3);
  }, [catalogs.live]);
  const featured = films.find((i) => i.image) ?? series.find((i) => i.image);
  // Un clic sur « Reprendre » relance directement la lecture là où elle s'était arrêtée.
  const resume = useMemo(() => new Map(history.map((e) => [entryKey(e.playback), e])), [history]);
  const resumeItems = useMemo(() => history.map((e) => e.playback.item), [history]);

  if (!catalogs.vod && loading) return <Loading />;

  return (
    <div className="flex flex-col gap-6">
      {featured ? (
        <Hero
          item={featured}
          creds={creds}
          onInfo={onOpen}
          onPlay={(item, ext) => onPlay({ kind: "movie", item, id: item.id, ext, title: item.title })}
        />
      ) : (
        <div className="h-24" />
      )}

      <nav className="grid grid-cols-3 gap-3 px-4 sm:gap-5 sm:px-12">
        {SECTIONS.map(({ section, hash, tile }) => (
          <a
            key={section}
            href={hash}
            className="group relative flex h-24 items-center justify-center overflow-hidden rounded-lg border-2 border-white/15 bg-panel transition duration-200 hover:scale-[1.03] hover:border-white sm:h-40"
          >
            <span className="absolute inset-0 flex opacity-30 transition group-hover:opacity-55">
              {section !== "live" &&
                (section === "vod" ? films : series)
                  .filter((i) => i.image)
                  .slice(1, 5)
                  .map((i) => <img key={i.id} src={i.image} alt="" referrerPolicy="no-referrer" className="w-1/4 object-cover" />)}
            </span>
            <span className="relative text-center">
              <span className="block text-xl font-black tracking-wider drop-shadow-lg sm:text-4xl sm:tracking-[0.2em]">{tile}</span>
              <span className="text-xs font-semibold text-white/60 sm:text-sm">
                {catalogs[section] ? `${catalogs[section].items.length.toLocaleString("fr-FR")} ${section === "live" ? "chaînes" : "titres"}` : "…"}
              </span>
            </span>
          </a>
        ))}
      </nav>

      <Rail
        title="Reprendre la lecture"
        items={resumeItems}
        onOpen={(item) => {
          const entry = resume.get(entryKey({ item }));
          if (entry) onPlay(entry.playback);
        }}
        details={(item) => {
          const entry = resume.get(entryKey({ item }));
          if (!entry) return undefined;
          const left = Math.max(0, Math.round((entry.duration - entry.position) / 60));
          const episode = entry.playback.kind === "series" ? entry.playback.title.split(" · ").pop() : "";
          const remaining = entry.duration > 0 ? `${left} min restantes` : "";
          return { progress: progress(entry), subtitle: [episode, remaining].filter(Boolean).join(" · ") };
        }}
      />
      <Rail title="Mes chaînes favorites" items={favorites.filter((i) => i.section === "live")} onOpen={onOpen} />
      <Rail title="Mes films et séries favoris" items={favorites.filter((i) => i.section !== "live")} onOpen={onOpen} />
      <Rail title="Films ajoutés récemment" items={films.slice(0, 24)} onOpen={onOpen} onSeeAll={() => (window.location.hash = "#/films")} />
      <Rail title="Top 10 des films les mieux notés" items={top} onOpen={onOpen} ranked />
      <Rail title="Séries mises à jour" items={series.slice(0, 24)} onOpen={onOpen} onSeeAll={() => (window.location.hash = "#/series")} />
      {channels.map((group) => (
        <Rail key={group.id} title={group.name} items={group.items.slice(0, 24)} onOpen={onOpen} onSeeAll={() => onCategory("live", group.id)} />
      ))}
    </div>
  );
}

function SectionPage({
  section,
  catalog,
  category,
  onCategory,
  creds,
  onOpen,
  onPlay,
}: {
  section: Section;
  catalog: LocalCatalog;
  category: string;
  onCategory: (id: string) => void;
  creds: XtreamCredentials;
  onOpen: (item: Item) => void;
  onPlay: (playback: Playback) => void;
}) {
  const [shown, setShown] = useState(6);
  const [filter, setFilter] = useState("");
  const needle = useDeferredValue(filter.trim());
  const groups = useMemo(() => byCategory(catalog), [catalog]);
  const featured = useMemo(() => (section === "live" ? undefined : newest(catalog.local).find((i) => i.image)), [catalog, section]);
  const label = SECTIONS.find((s) => s.section === section)!.label;
  const current = groups.find((g) => g.id === category);
  const hero = current || needle ? undefined : featured;
  const options = useMemo(
    () => [
      { value: "", label: "Toutes les catégories" },
      ...groups.map((g) => ({ value: g.id, label: g.name, count: g.items.length })),
    ],
    [groups],
  );
  const matches = useMemo(
    () => (needle ? filterByQuery(current?.items ?? catalog.items, needle, (i) => i.title) : undefined),
    [catalog, current, needle],
  );

  return (
    <div className="flex flex-col gap-6">
      {hero && (
        <Hero
          item={hero}
          creds={creds}
          onInfo={onOpen}
          onPlay={(item, ext) => onPlay({ kind: "movie", item, id: item.id, ext, title: item.title })}
        />
      )}
      <div className={`flex flex-wrap items-center gap-6 px-4 sm:px-12 ${hero ? "" : "pt-32 sm:pt-24"}`}>
        <h1 className="text-3xl font-black">{label}</h1>
        <Combobox label="Catégorie" options={options} value={current?.id ?? ""} onChange={onCategory} />
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={current ? "Filtrer cette catégorie" : `Filtrer : ${label.toLowerCase()}`}
          aria-label="Filtrer la page"
          className="w-60 max-w-full rounded border border-white/30 bg-night px-3 py-2 text-sm select-text focus:border-white"
        />
      </div>
      {groups.length === 0 && <p className="px-4 text-white/50 sm:px-12">Aucun contenu dans cette section.</p>}
      {matches ? (
        <>
          <p className="px-4 text-sm text-white/50 sm:px-12">{matches.length.toLocaleString("fr-FR")} résultat(s)</p>
          <Grid key={`${current?.id}-${needle}`} items={matches} onOpen={onOpen} />
        </>
      ) : current ? (
        <Grid key={current.id} items={current.items} onOpen={onOpen} />
      ) : (
        <>
          {groups.slice(0, shown).map((g) => (
            <Rail key={g.id} title={g.name} items={g.items.slice(0, 24)} onOpen={onOpen} onSeeAll={() => onCategory(g.id)} />
          ))}
          {shown < groups.length && <LoadMore onVisible={() => setShown(shown + 4)} />}
        </>
      )}
    </div>
  );
}

function Grid({ items, onOpen }: { items: Item[]; onOpen: (item: Item) => void }) {
  const [shown, setShown] = useState(60);
  const columns = items[0]?.section === "live" ? "minmax(12rem,1fr)" : "minmax(8.5rem,1fr)";
  return (
    <div className="px-4 sm:px-12">
      <ul className="grid gap-x-3 gap-y-6" style={{ gridTemplateColumns: `repeat(auto-fill, ${columns})` }}>
        {items.slice(0, shown).map((item) => (
          <li key={`${item.section}-${item.id}`} className="min-w-0">
            <Card item={item} onOpen={onOpen} />
          </li>
        ))}
      </ul>
      {shown < items.length && <LoadMore onVisible={() => setShown(shown + 60)} />}
    </div>
  );
}

function FavoritesPage({ items, onOpen }: { items: Item[]; onOpen: (item: Item) => void }) {
  return (
    <div className="flex flex-col gap-10 pt-32 sm:pt-24">
      <h1 className="px-4 text-3xl font-black sm:px-12">Favoris</h1>
      {items.length === 0 && (
        <p className="px-4 text-white/50 sm:px-12">Ajoutez des chaînes, des films et des séries avec le cœur : vous les retrouverez ici.</p>
      )}
      {SECTIONS.map(({ section, label }) => {
        const group = items.filter((i) => i.section === section);
        return (
          group.length > 0 && (
            <section key={section} className="flex flex-col gap-4">
              <h2 className="px-4 text-xl font-bold sm:px-12">{label}</h2>
              <Grid items={group} onOpen={onOpen} />
            </section>
          )
        );
      })}
    </div>
  );
}

function Search({ catalogs, query, onOpen }: { catalogs: Catalogs; query: string; onOpen: (item: Item) => void }) {
  const results = useMemo(() => {
    return SECTIONS.map((s) => ({
      ...s,
      items: filterByQuery(catalogs[s.section]?.items ?? [], query, (i) => i.title),
    })).filter((s) => s.items.length > 0);
  }, [catalogs, query]);

  return (
    <div className="flex flex-col gap-10 pt-32 sm:pt-24">
      {results.length === 0 && <p className="px-4 text-white/50 sm:px-12">Aucun résultat pour « {query} ».</p>}
      {results.map((group) => (
        <section key={group.section} className="flex flex-col gap-4">
          <h2 className="px-4 text-xl font-bold sm:px-12">{group.label}</h2>
          <Grid key={query} items={group.items} onOpen={onOpen} />
        </section>
      ))}
    </div>
  );
}
