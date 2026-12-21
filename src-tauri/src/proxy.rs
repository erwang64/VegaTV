//! Lecture directe (MP4, MKV lisible tel quel) : la webview est servie par une adresse sécurisée
//! et refuse les adresses http des fournisseurs. Ce protocole relaie les requêtes, Range compris.

use tauri::http::{Request, Response};

/// Taille maximale d'une réponse : le protocole ne sait pas diffuser, on découpe.
const WINDOW: u64 = 8 * 1024 * 1024;

fn decode(path: &str) -> Option<String> {
    let bytes = path.trim_start_matches('/').as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn error(status: u16) -> Response<Vec<u8>> {
    Response::builder().status(status).body(Vec::new()).unwrap()
}

pub async fn relay(request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let Some(url) = decode(request.uri().path()).filter(|u| u.starts_with("http")) else {
        return error(400);
    };
    let (start, wanted_end) = request
        .headers()
        .get("range")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("bytes="))
        .and_then(|v| v.split_once('-'))
        .map(|(a, b)| (a.parse::<u64>().unwrap_or(0), b.parse::<u64>().ok()))
        .unwrap_or((0, None));
    let end = wanted_end.map_or(start + WINDOW - 1, |e| e.min(start + WINDOW - 1));

    let Ok(mut upstream) = crate::net::get(&url, Some(format!("bytes={start}-{end}"))).await else {
        return error(502);
    };
    let status = upstream.status().as_u16();
    if !(200..300).contains(&status) {
        return error(status);
    }
    let partial = status == 206;
    let total = if partial {
        upstream
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.rsplit('/').next())
            .and_then(|v| v.parse::<u64>().ok())
    } else {
        upstream.content_length()
    };
    // Si le serveur ignore Range, on saute les premiers octets nous-mêmes.
    let mut skip = if partial { 0 } else { start };
    let limit = (end - start + 1) as usize;
    let mut data = Vec::new();
    while data.len() < limit {
        match upstream.chunk().await {
            Ok(Some(chunk)) => {
                let mut chunk = &chunk[..];
                if skip > 0 {
                    let cut = skip.min(chunk.len() as u64) as usize;
                    skip -= cut as u64;
                    chunk = &chunk[cut..];
                }
                data.extend_from_slice(&chunk[..chunk.len().min(limit - data.len())]);
            }
            _ => break,
        }
    }
    let mut response = Response::builder()
        .header("Accept-Ranges", "bytes")
        .header("Access-Control-Allow-Origin", "*")
        .header(
            "Content-Type",
            upstream
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("video/mp4"),
        );
    let last = start + data.len().max(1) as u64 - 1;
    response = match total {
        Some(total) => response
            .status(206)
            .header("Content-Range", format!("bytes {start}-{last}/{total}")),
        None => response
            .status(206)
            .header("Content-Range", format!("bytes {start}-{last}/*")),
    };
    response
        .header("Content-Length", data.len())
        .body(data)
        .unwrap_or_else(|_| error(500))
}
