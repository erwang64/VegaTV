import { useEffect, useRef, useState, type FormEvent } from "react";
import { PhonePairing, type PairedPlaylist } from "../components/PhonePairing";
import { Button, Field, Page } from "../components/ui";
import { platform } from "../lib/platform";
import { authenticate, normalizeServer, parsePlaylistUrl, type XtreamCredentials } from "../lib/xtream";

export function XtreamForm({
  initial,
  onSave,
  onCancel,
  onDelete,
}: {
  initial?: { name: string; xtream: XtreamCredentials };
  onSave: (values: { name: string; xtream: XtreamCredentials }) => void;
  onCancel?: () => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [server, setServer] = useState(initial?.xtream.server ?? "");
  const [username, setUsername] = useState(initial?.xtream.username ?? "");
  const [password, setPassword] = useState(initial?.xtream.password ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // Évite d'enregistrer si l'écran a été quitté pendant la vérification.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function changeServer(value: string) {
    const parsed = parsePlaylistUrl(value);
    if (!parsed) return setServer(value);
    setServer(parsed.server);
    setUsername(parsed.username);
    setPassword(parsed.password);
  }

  async function submit(event?: FormEvent, values = { name, server, username, password }) {
    event?.preventDefault();
    setError("");
    let creds: XtreamCredentials;
    try {
      creds = { server: normalizeServer(values.server), username: values.username.trim(), password: values.password.trim() };
    } catch {
      return setError("Adresse du serveur invalide.");
    }
    setLoading(true);
    try {
      await authenticate(creds);
      if (mounted.current) onSave({ name: values.name.trim() || "Ma playlist", xtream: creds });
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mounted.current) setLoading(false);
    }
  }

  /** Playlist envoyée depuis un téléphone : on remplit le formulaire et on se connecte. */
  function receive(playlist: PairedPlaylist) {
    const parsed = parsePlaylistUrl(playlist.server);
    const values = {
      name: playlist.name || name,
      server: parsed?.server ?? playlist.server,
      username: parsed?.username ?? playlist.username,
      password: parsed?.password ?? playlist.password,
    };
    setName(values.name);
    setServer(values.server);
    setUsername(values.username);
    setPassword(values.password);
    void submit(undefined, values);
  }

  // Sur téléphone et tablette on tape directement : le QR code sert au PC et à la TV.
  const pairing = !initial && platform !== "mobile";

  return (
    <Page>
      <div className="flex w-full flex-col items-center justify-center gap-10 lg:flex-row lg:items-start">
      <form onSubmit={submit} className="flex w-full max-w-md flex-col gap-4">
        <h1 className="text-3xl font-bold">{initial ? "Modifier la playlist" : "Ajouter une playlist"}</h1>
        <p className="text-sm text-white/50">
          Entrez vos codes Xtream. Vous pouvez aussi coller votre lien M3U complet dans le champ serveur.
        </p>
        <Field
          label="Nom de la playlist"
          placeholder="Salon, Maison…"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={30}
          autoFocus={platform === "desktop"}
          required
        />
        <Field
          label="Adresse du serveur"
          placeholder="http://exemple.com:8080"
          value={server}
          onChange={(e) => changeServer(e.target.value)}
          required
        />
        <Field label="Nom d'utilisateur" value={username} onChange={(e) => setUsername(e.target.value)} required />
        <Field
          label="Mot de passe"
          type={showPassword ? "text" : "password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <label className="flex items-center gap-2 text-sm text-white/50">
          <input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} />
          Afficher le mot de passe
        </label>
        {error && (
          <p role="alert" className="rounded bg-red-500/15 px-4 py-3 text-sm text-red-300">
            {error}
          </p>
        )}
        <Button type="submit" disabled={loading}>
          {loading ? "Connexion…" : initial ? "Enregistrer" : "Continuer"}
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Retour
          </Button>
        )}
        {onDelete && (
          <Button variant="danger" onClick={confirmDelete ? onDelete : () => setConfirmDelete(true)}>
            {confirmDelete ? "Confirmer la suppression (profils compris)" : "Supprimer la playlist"}
          </Button>
        )}
      </form>
      {pairing && <PhonePairing onReceived={receive} />}
      </div>
    </Page>
  );
}
