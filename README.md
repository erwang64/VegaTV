# VegaTV

Lecteur IPTV (Xtream Codes) : React + TypeScript + Tailwind, backend Spring Boot (Java 21) pour le web, Tauri 2 pour le bureau.

CODE DOWNLOADER : 9203205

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
   l'installateur Windows, `latest.json` et l'APK Android.

La clé privée de signature reste hors du dépôt. Le workflow la lit dans les secrets du dépôt
`TAURI_SIGNING_PRIVATE_KEY` (contenu du fichier `.key`) et `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
Pour un build local signé : `TAURI_SIGNING_PRIVATE_KEY=<chemin du .key> npm run tauri build`.

## Android (téléphone, tablette, Android TV)

Même application, empaquetée par Tauri. Il faut le SDK Android avec le NDK, et les variables `ANDROID_HOME`,
`NDK_HOME` et `JAVA_HOME` :

```sh
rustup target add aarch64-linux-android armv7-linux-androideabi
npx tauri android build --apk --target aarch64 armv7
```

L'APK est signé avec la clé décrite dans `src-tauri/gen/android/keystore.properties` (non versionné) :
`storeFile`, `storePassword`, `keyAlias`, `keyPassword`. Sur GitHub, le workflow lit les secrets
`ANDROID_KEYSTORE_BASE64` (le fichier `.jks` encodé en base64), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`
et `ANDROID_KEY_PASSWORD`. Gardez une copie de la clé : sans elle, les mises à jour ne s'installent plus.

Sur Android TV, les flèches de la télécommande déplacent le focus et Retour ferme ce qui est ouvert.
Pour ajouter une playlist depuis un téléphone, l'écran d'ajout affiche un QR code : l'application ouvre un mini-serveur
sur le Wi-Fi local, protégé par un code à 6 chiffres, et le ferme dès la playlist reçue.
