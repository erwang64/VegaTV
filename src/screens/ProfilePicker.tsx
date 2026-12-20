import { useState } from "react";
import { Avatar, Button, Page } from "../components/ui";
import type { Profile } from "../lib/profiles";

export function ProfilePicker({
  profiles,
  playlistName,
  onPlaylists,
  onSelect,
  onEdit,
  onCreate,
}: {
  profiles: Profile[];
  playlistName: string;
  onPlaylists: () => void;
  onSelect: (profile: Profile) => void;
  onEdit: (profile: Profile) => void;
  onCreate: () => void;
}) {
  const [managing, setManaging] = useState(false);

  return (
    <Page>
      <h1 className="text-4xl font-medium sm:text-5xl">{managing ? "Gérer les profils" : "Qui regarde ?"}</h1>
      <ul className="flex flex-wrap justify-center gap-6">
        {profiles.map((profile) => (
          <li key={profile.id}>
            <button
              type="button"
              onClick={() => (managing ? onEdit(profile) : onSelect(profile))}
              className="group flex w-36 flex-col items-center gap-3"
            >
              <span className="relative size-32 rounded-md ring-white transition group-hover:ring-4">
                <Avatar name={profile.name} color={profile.color} />
                {managing && (
                  <span className="absolute inset-0 flex items-center justify-center rounded-md bg-black/60 text-sm font-semibold">
                    Modifier
                  </span>
                )}
              </span>
              <span className="w-full truncate text-white/60 group-hover:text-white">{profile.name}</span>
            </button>
          </li>
        ))}
        <li>
          <button type="button" onClick={onCreate} className="group flex w-36 flex-col items-center gap-3">
            <span className="flex size-32 items-center justify-center rounded-md border-2 border-dashed border-white/20 text-4xl text-white/40 transition group-hover:border-white group-hover:text-white">
              +
            </span>
            <span className="text-white/40">Ajouter</span>
          </button>
        </li>
      </ul>
      <div className="flex flex-wrap justify-center gap-3">
        <Button variant="ghost" onClick={() => setManaging(!managing)}>
          {managing ? "Terminé" : "Gérer les profils"}
        </Button>
        <Button variant="ghost" onClick={onPlaylists}>
          Playlist : {playlistName}
        </Button>
      </div>
    </Page>
  );
}
