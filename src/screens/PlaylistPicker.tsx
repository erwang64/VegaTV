import { Button, Page } from "../components/ui";
import type { Playlist } from "../lib/profiles";

export function PlaylistPicker({
  playlists,
  activeId,
  onSelect,
  onEdit,
  onCreate,
}: {
  playlists: Playlist[];
  activeId: string;
  onSelect: (playlist: Playlist) => void;
  onEdit: (playlist: Playlist) => void;
  onCreate: () => void;
}) {
  return (
    <Page>
      <h1 className="text-4xl font-medium">Mes playlists</h1>
      <ul className="flex w-full max-w-md flex-col gap-3">
        {playlists.map((playlist) => (
          <li key={playlist.id} className="flex items-stretch gap-2">
            <button
              type="button"
              onClick={() => onSelect(playlist)}
              aria-current={playlist.id === activeId}
              className="min-w-0 flex-1 rounded border border-white/20 bg-panel px-4 py-3 text-left hover:border-white aria-[current=true]:border-vega"
            >
              <span className="block truncate font-bold">{playlist.name}</span>
              <span className="block truncate text-sm text-white/50">{playlist.xtream.server}</span>
            </button>
            <Button variant="ghost" onClick={() => onEdit(playlist)} aria-label={`Modifier ${playlist.name}`}>
              Modifier
            </Button>
          </li>
        ))}
      </ul>
      <Button variant="secondary" onClick={onCreate}>
        Ajouter une playlist
      </Button>
    </Page>
  );
}
