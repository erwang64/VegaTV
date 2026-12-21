# VegaTV

Lecteur IPTV (Xtream Codes) : React + TypeScript + Tailwind, backend Spring Boot (Java 21) pour le web, Tauri 2 pour le bureau.

## Version web

```sh
npm install
cd backend && ./mvnw spring-boot:run   # terminal 1 (port 8080) ; sous PowerShell : .\mvnw spring-boot:run
npm run dev                            # terminal 2 : http://localhost:1420
```

Le backend relaie l'API et les flux (le navigateur bloquerait la plupart des serveurs IPTV). Il n'écoute qu'en local :
avant de l'héberger, ajouter une authentification et interdire les adresses du réseau privé.

## Son Dolby (media-core)

Les navigateurs ne lisent pas toujours le son Dolby (AC3 / EAC3). `media-core`, écrit en Rust et compilé en WebAssembly,
le convertit en AAC dans l'application, sans programme externe. Le résultat est versionné dans `src/media/vega_media.wasm` ;
il n'est à recompiler qu'après une modification de `media-core` :

```sh
rustup target add wasm32-unknown-unknown   # une seule fois
npm run build:media
cargo test --release --manifest-path media-core/Cargo.toml
```

L'AC3 est décodé par `filmcraft-ac3` et l'EAC3 par `oxideav-ac3` : sur les échantillons de référence publics, le premier
refuse une partie des EAC3 et le second produit un claquement sur une trame AC3 valide. À revérifier avant toute mise à jour.

## Tests et bureau

```sh
npm test && (cd backend && ./mvnw test)
npm run tauri dev    # application bureau (sans backend)
npm run tauri build  # installateur
```

Les profils et identifiants sont enregistrés localement, non chiffrés.

## Publier une version (mise à jour automatique)

L'application vérifie au lancement la dernière release GitHub et propose la mise à jour : le setup est téléchargé,
vérifié avec la clé publique de `tauri.conf.json`, puis installé, et VegaTV redémarre.

1. Changer la version dans `package.json`, `src-tauri/Cargo.toml` et `src-tauri/tauri.conf.json`, puis pousser.
2. Créer une release GitHub avec le tag `vX.Y.Z` correspondant : le workflow `release.yml` compile, signe et y ajoute
   l'installateur et `latest.json`.

La clé privée de signature reste hors du dépôt. Le workflow la lit dans les secrets du dépôt
`TAURI_SIGNING_PRIVATE_KEY` (contenu du fichier `.key`) et `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
Pour un build local signé : `TAURI_SIGNING_PRIVATE_KEY=<chemin du .key> npm run tauri build`.
