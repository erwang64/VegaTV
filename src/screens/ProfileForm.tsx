import { useState, type FormEvent } from "react";
import { Avatar, Button, Field, Page } from "../components/ui";
import { AVATAR_COLORS, type Profile } from "../lib/profiles";

export function ProfileForm({
  profile,
  onSave,
  onCancel,
  onDelete,
}: {
  profile?: Profile;
  onSave: (values: { name: string; color: string }) => void;
  onCancel?: () => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(profile?.name ?? "");
  const [color, setColor] = useState(profile?.color ?? AVATAR_COLORS[0]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) onSave({ name: name.trim(), color });
  }

  return (
    <Page>
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-5">
        <h1 className="text-3xl font-bold">{profile ? "Modifier le profil" : "Créer un profil"}</h1>
        <div className="mx-auto size-28">
          <Avatar name={name} color={color} />
        </div>
        <div className="flex justify-center gap-3">
          {AVATAR_COLORS.map((value) => (
            <button
              key={value}
              type="button"
              aria-label={`Couleur ${value}`}
              aria-pressed={color === value}
              onClick={() => setColor(value)}
              className="size-8 rounded-full border-2 border-transparent aria-pressed:border-white"
              style={{ backgroundColor: value }}
            />
          ))}
        </div>
        <Field
          label="Nom du profil"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={20}
          autoFocus
          required
        />
        <Button type="submit" disabled={!name.trim()}>
          {profile ? "Enregistrer" : "Continuer"}
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
        )}
        {onDelete && (
          <Button variant="danger" onClick={confirmDelete ? onDelete : () => setConfirmDelete(true)}>
            {confirmDelete ? "Confirmer la suppression" : "Supprimer le profil"}
          </Button>
        )}
      </form>
    </Page>
  );
}
