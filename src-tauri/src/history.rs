//! Historique de lecture : un fichier JSON par profil, dans le dossier de l'application.
//! Rien ne quitte l'appareil.

use std::fs;
use std::path::PathBuf;

use tauri::{AppHandle, Manager};

use crate::playlist::file_name;

fn path(app: &AppHandle, key: &str) -> Result<PathBuf, String> {
    let folder = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("history");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    Ok(folder.join(file_name(key)))
}

/// Contenu du fichier, vide s'il n'existe pas encore.
#[tauri::command]
pub fn read_history(app: AppHandle, key: String) -> Result<String, String> {
    Ok(fs::read_to_string(path(&app, &key)?).unwrap_or_default())
}

#[tauri::command]
pub fn write_history(app: AppHandle, key: String, data: String) -> Result<(), String> {
    let target = path(&app, &key)?;
    // Écriture puis renommage : une fermeture en cours de route ne corrompt pas le fichier.
    let temporary = target.with_extension("tmp");
    fs::write(&temporary, data).map_err(|e| e.to_string())?;
    fs::rename(&temporary, &target).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_history(app: AppHandle, key: String) -> Result<(), String> {
    match fs::remove_file(path(&app, &key)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}
