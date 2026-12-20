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

## Tests et bureau

```sh
npm test && (cd backend && ./mvnw test)
npm run tauri dev    # application bureau (sans backend)
npm run tauri build  # installateur
```

Les profils et identifiants sont enregistrés localement, non chiffrés.
