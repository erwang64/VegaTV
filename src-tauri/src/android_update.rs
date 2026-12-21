//! Mise à jour sur Android : Rust télécharge l'APK de la dernière release GitHub,
//! puis le module Kotlin `ApkPlugin` ouvre l'installateur d'Android.
//! Android refuse une mise à jour signée par une autre clé que l'application installée.

use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, State, Wry};
use tauri_plugin_http::reqwest;

/// Seules les releases de notre dépôt peuvent être installées.
const ALLOWED: &str = "https://github.com/erwang64/VegaTV/releases/download/";

pub struct Installer(PluginHandle<Wry>);

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("apk")
        .setup(|app, api| {
            let handle = api.register_android_plugin("com.vegatv.app", "ApkPlugin")?;
            app.manage(Installer(handle));
            Ok(())
        })
        .build()
}

#[derive(Clone, Serialize)]
pub struct Progress {
    received: u64,
    total: Option<u64>,
}

#[derive(Serialize)]
struct InstallArgs {
    path: String,
}

/// Télécharge l'APK dans le cache de l'application et renvoie son chemin.
#[tauri::command]
pub async fn download_update(app: AppHandle, url: String, on_progress: Channel<Progress>) -> Result<String, String> {
    if !url.starts_with(ALLOWED) || !url.ends_with(".apk") {
        return Err("adresse refusée".into());
    }
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| "client")?;
    let mut response = client.get(&url).send().await.map_err(|_| "connexion")?;
    if !response.status().is_success() {
        return Err(format!("statut {}", response.status().as_u16()));
    }
    let total = response.content_length();
    let mut body = Vec::with_capacity(total.unwrap_or(0) as usize);
    let mut last = Instant::now();
    while let Some(chunk) = response.chunk().await.map_err(|_| "lecture")? {
        body.extend_from_slice(&chunk);
        if last.elapsed() >= Duration::from_millis(150) {
            last = Instant::now();
            let _ = on_progress.send(Progress { received: body.len() as u64, total });
        }
    }
    let _ = on_progress.send(Progress { received: body.len() as u64, total });

    let folder = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("updates");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let target = folder.join("VegaTV.apk");
    std::fs::write(&target, body).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().into_owned())
}

/// Ouvre l'installateur d'Android. La première fois, Android demande d'autoriser VegaTV à installer des applications.
#[tauri::command]
pub async fn install_update(installer: State<'_, Installer>, path: String) -> Result<(), String> {
    installer
        .0
        .run_mobile_plugin::<()>("install", InstallArgs { path })
        .map_err(|e| e.to_string())
}
