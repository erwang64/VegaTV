//! Lecture d'un flux vidéo par Rust, morceau par morceau, à la demande du lecteur.
//! La webview refuserait ces adresses : les fournisseurs n'envoient pas d'en-têtes CORS.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::State;
use tauri::ipc::Response;
use tauri_plugin_http::reqwest;
use tokio::sync::Notify;

const CHUNK: usize = 256 * 1024;

struct Stream {
    response: tokio::sync::Mutex<reqwest::Response>,
    closed: Notify,
}

#[derive(Default)]
pub struct Streams(Mutex<HashMap<u32, Arc<Stream>>>);

#[derive(Serialize)]
pub struct Opened {
    status: u16,
    length: Option<u64>,
    /// Texte du serveur quand il refuse.
    reason: Option<String>,
}

// Les messages d'erreur ne reprennent jamais l'URL : elle contient le mot de passe.
#[tauri::command]
pub async fn stream_open(
    streams: State<'_, Streams>,
    id: u32,
    url: String,
    start: u64,
) -> Result<Opened, String> {
    let range = (start > 0).then(|| format!("bytes={start}-"));
    let response = crate::net::get(&url, range).await?;
    let status = response.status().as_u16();
    if !response.status().is_success() {
        return Ok(Opened {
            status,
            length: None,
            reason: Some(crate::net::reason(response).await),
        });
    }
    let opened = Opened {
        status,
        length: response.content_length(),
        reason: None,
    };
    let stream = Stream {
        response: tokio::sync::Mutex::new(response),
        closed: Notify::new(),
    };
    streams
        .0
        .lock()
        .map_err(|_| "état")?
        .insert(id, Arc::new(stream));
    Ok(opened)
}

/// Prochains octets ; vide à la fin du flux.
#[tauri::command]
pub async fn stream_read(streams: State<'_, Streams>, id: u32) -> Result<Response, String> {
    let stream = streams
        .0
        .lock()
        .map_err(|_| "état")?
        .get(&id)
        .cloned()
        .ok_or("fermé")?;
    let read = async {
        let mut response = stream.response.lock().await;
        let mut data = Vec::new();
        // Regroupe les petits paquets, sans faire attendre un direct plus de 100 ms.
        let deadline = tokio::time::sleep(Duration::from_millis(100));
        tokio::pin!(deadline);
        loop {
            tokio::select! {
                biased;
                chunk = response.chunk() => match chunk.map_err(|_| "lecture")? {
                    Some(chunk) => data.extend_from_slice(&chunk),
                    None => return Ok(data),
                },
                _ = &mut deadline, if !data.is_empty() => return Ok(data),
            }
            if data.len() >= CHUNK {
                return Ok::<_, String>(data);
            }
        }
    };
    tokio::select! {
        data = read => data.map(Response::new),
        _ = stream.closed.notified() => Err("fermé".into()),
    }
}

#[tauri::command]
pub fn stream_close(streams: State<'_, Streams>, id: u32) {
    if let Some(stream) = streams.0.lock().ok().and_then(|mut s| s.remove(&id)) {
        stream.closed.notify_one();
    }
}
