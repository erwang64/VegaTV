//! Téléchargement de la playlist avec progression, et stockage dans les fichiers de l'application.

use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::ipc::{Channel, InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};
use tauri_plugin_http::reqwest;

#[derive(Clone, Serialize)]
pub struct Progress {
    received: u64,
    total: Option<u64>,
}

// Les messages d'erreur ne reprennent jamais l'URL : elle contient le mot de passe.
#[tauri::command]
pub async fn download(url: String, on_progress: Channel<Progress>) -> Result<Response, String> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| "client")?;
    let mut response = client.get(url).send().await.map_err(|_| "connexion")?;
    if !response.status().is_success() {
        return Err(format!("statut {}", response.status().as_u16()));
    }
    let total = response.content_length();
    // Réservé d'emblée : sans cela le tampon double plusieurs fois, et la mémoire des téléviseurs est comptée.
    let mut body = Vec::with_capacity(total.unwrap_or(0).min(64 << 20) as usize);
    let mut last = Instant::now();
    while let Some(chunk) = response.chunk().await.map_err(|_| "lecture")? {
        body.extend_from_slice(&chunk);
        if last.elapsed() >= Duration::from_millis(150) {
            last = Instant::now();
            let _ = on_progress.send(Progress {
                received: body.len() as u64,
                total,
            });
        }
    }
    let _ = on_progress.send(Progress {
        received: body.len() as u64,
        total,
    });
    Ok(Response::new(body))
}

/// Nom de fichier stable (FNV-1a) : la clé contient une adresse et un identifiant.
pub(crate) fn file_name(key: &str) -> String {
    let hash = key.bytes().fold(0xcbf29ce484222325_u64, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3)
    });
    format!("{hash:016x}.json")
}

fn path(app: &AppHandle, key: &str) -> Result<PathBuf, String> {
    let folder = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("playlists");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    Ok(folder.join(file_name(key)))
}

/// Le contenu arrive en binaire, la clé dans un en-tête.
#[tauri::command]
pub fn write_cache(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let key = request
        .headers()
        .get("key")
        .and_then(|v| v.to_str().ok())
        .ok_or("clé absente")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("contenu binaire attendu".into());
    };
    let target = path(&app, key)?;
    // Écriture puis renommage : une fermeture en cours de route ne corrompt pas le fichier.
    let temporary = target.with_extension("tmp");
    fs::write(&temporary, bytes).map_err(|e| e.to_string())?;
    fs::rename(&temporary, &target).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn read_cache(app: AppHandle, key: String) -> Result<Response, String> {
    Ok(Response::new(
        fs::read(path(&app, &key)?).unwrap_or_default(),
    ))
}

#[tauri::command]
pub fn delete_cache(app: AppHandle, key: String) -> Result<(), String> {
    match fs::remove_file(path(&app, &key)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}
