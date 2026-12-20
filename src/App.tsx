import { useState } from "react";
import { deleteCache } from "./lib/cache";
import { loadLibrary, saveLibrary, type Library, type Playlist, type Profile } from "./lib/profiles";
import { Browse } from "./screens/Browse";
import { CountryScreen } from "./screens/CountryScreen";
import { PlaylistPicker } from "./screens/PlaylistPicker";
import { ProfileForm } from "./screens/ProfileForm";
import { ProfilePicker } from "./screens/ProfilePicker";
import { XtreamForm } from "./screens/XtreamForm";

type Screen =
  | { name: "profiles" }
  | { name: "profileForm"; id?: string }
  | { name: "playlists" }
  | { name: "playlistForm"; id?: string }
  | { name: "home" | "country"; id: string };

export default function App() {
  const [library, setLibrary] = useState(loadLibrary);
  const [screen, setScreen] = useState<Screen>({ name: "profiles" });
  const { playlists } = library;
  const active = playlists.find((p) => p.id === library.activeId) ?? playlists[0];

  function update(next: Library) {
    saveLibrary(next);
    setLibrary(next);
  }

  const replace = (playlist: Playlist) =>
    update({ ...library, playlists: playlists.map((p) => (p.id === playlist.id ? playlist : p)) });

  function go(next: Screen) {
    window.location.hash = "";
    setScreen(next);
  }

  // 1. D'abord un compte Xtream.
  if (!active || screen.name === "playlistForm") {
    const edited = screen.name === "playlistForm" ? playlists.find((p) => p.id === screen.id) : undefined;
    return (
      <XtreamForm
        key={edited?.id ?? "new"}
        initial={edited}
        onCancel={active ? () => go({ name: "playlists" }) : undefined}
        onDelete={
          edited &&
          (() => {
            void deleteCache(edited.xtream);
            update({ ...library, playlists: playlists.filter((p) => p.id !== edited.id) });
            go({ name: "playlists" });
          })
        }
        onSave={(values) => {
          if (edited) {
            replace({ ...edited, ...values });
            go({ name: "playlists" });
          } else {
            const id = crypto.randomUUID();
            update({ playlists: [...playlists, { id, ...values, profiles: [] }], activeId: id });
            go({ name: "profiles" });
          }
        }}
      />
    );
  }

  if (screen.name === "playlists") {
    return (
      <PlaylistPicker
        playlists={playlists}
        activeId={active.id}
        onSelect={(p) => {
          update({ ...library, activeId: p.id });
          go({ name: "profiles" });
        }}
        onEdit={(p) => go({ name: "playlistForm", id: p.id })}
        onCreate={() => go({ name: "playlistForm" })}
      />
    );
  }

  const { profiles } = active;

  if (screen.name === "home" || screen.name === "country") {
    const profile = profiles.find((p) => p.id === screen.id);
    if (profile) {
      const change = (changes: Partial<Profile>) =>
        replace({ ...active, profiles: profiles.map((p) => (p.id === profile.id ? { ...p, ...changes } : p)) });
      const home = () => go({ name: "home", id: profile.id });
      // Le pays est demandé avant la première visite.
      if (screen.name === "country" || profile.country === undefined) {
        return (
          <CountryScreen
            value={profile.country}
            onCancel={profile.country === undefined ? undefined : home}
            onSave={(country) => {
              change({ country });
              home();
            }}
          />
        );
      }
      return (
        <Browse
          key={`${active.id}-${profile.id}`}
          profile={profile}
          creds={active.xtream}
          onSwitchProfile={() => go({ name: "profiles" })}
          onPlaylists={() => go({ name: "playlists" })}
          onCountry={() => go({ name: "country", id: profile.id })}
          onChange={change}
        />
      );
    }
  }

  // 2. Puis un profil.
  if (screen.name === "profileForm" || profiles.length === 0) {
    const edited = screen.name === "profileForm" ? profiles.find((p) => p.id === screen.id) : undefined;
    return (
      <ProfileForm
        key={edited?.id ?? "new"}
        profile={edited}
        onCancel={() => go({ name: profiles.length ? "profiles" : "playlists" })}
        onDelete={
          edited &&
          (() => {
            replace({ ...active, profiles: profiles.filter((p) => p.id !== edited.id) });
            go({ name: "profiles" });
          })
        }
        onSave={(values) => {
          if (edited) {
            replace({ ...active, profiles: profiles.map((p) => (p.id === edited.id ? { ...p, ...values } : p)) });
            go({ name: "profiles" });
          } else {
            const id = crypto.randomUUID();
            replace({ ...active, profiles: [...profiles, { id, ...values }] });
            // 3. Le premier profil ouvre directement l'application.
            go(profiles.length ? { name: "profiles" } : { name: "home", id });
          }
        }}
      />
    );
  }

  return (
    <ProfilePicker
      profiles={profiles}
      playlistName={active.name}
      onPlaylists={() => go({ name: "playlists" })}
      onSelect={(p) => go({ name: "home", id: p.id })}
      onEdit={(p) => go({ name: "profileForm", id: p.id })}
      onCreate={() => go({ name: "profileForm" })}
    />
  );
}
