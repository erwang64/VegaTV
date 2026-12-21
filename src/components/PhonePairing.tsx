import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";

export interface PairedPlaylist {
  name: string;
  server: string;
  username: string;
  password: string;
}

interface Started {
  url: string;
  address: string;
  code: string;
  qr: string;
}

/**
 * QR code pour ajouter la playlist depuis un téléphone du même Wi-Fi.
 * Le mini-serveur de l'application n'est ouvert que tant que ce panneau est affiché.
 */
export function PhonePairing({ onReceived }: { onReceived: (playlist: PairedPlaylist) => void }) {
  const [started, setStarted] = useState<Started>();
  const [error, setError] = useState("");
  const received = useRef(onReceived);
  received.current = onReceived;

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    const unlisten = listen<PairedPlaylist>("pairing", (event) => received.current(event.payload));
    invoke<Started>("pairing_start").then(
      (value) => !cancelled && setStarted(value),
      (e) => !cancelled && setError(String(e)),
    );
    return () => {
      cancelled = true;
      void unlisten.then((stop) => stop());
      void invoke("pairing_stop");
    };
  }, []);

  if (!isTauri()) return null;

  return (
    <aside className="flex w-full max-w-xs flex-col items-center gap-4 rounded-xl border border-white/10 bg-panel p-6 text-center">
      <h2 className="text-lg font-bold">Depuis votre téléphone</h2>
      {error ? (
        <p className="text-sm text-white/60">{error}</p>
      ) : (
        <>
          <div className="aspect-square w-52 overflow-hidden rounded-lg bg-white p-1">
            {started && <img src={`data:image/svg+xml;utf8,${encodeURIComponent(started.qr)}`} alt="QR code d'ajout depuis un téléphone" className="size-full" />}
          </div>
          <p className="text-sm text-white/60">Scannez avec l'appareil photo, connecté au même Wi-Fi, puis entrez vos codes.</p>
          <div>
            <p className="text-xs font-semibold tracking-wider text-white/40 uppercase">Code</p>
            <p className="font-mono text-3xl font-bold tracking-[0.3em] text-vega">{started?.code ?? "······"}</p>
          </div>
          {started && <p className="text-xs break-all text-white/40">Ou ouvrez {started.address}</p>}
        </>
      )}
    </aside>
  );
}
