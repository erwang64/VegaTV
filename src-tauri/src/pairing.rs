//! Ajout d'une playlist depuis un téléphone : un mini-serveur sur le Wi-Fi local, ouvert
//! seulement pendant l'écran d'ajout. Le téléphone scanne le QR code, saisit ses codes Xtream,
//! et ils arrivent directement dans l'application. Rien ne passe par Internet.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::net::{IpAddr, UdpSocket};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use qrcode::QrCode;
use qrcode::render::svg;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinHandle;

/// Au-delà, le serveur se ferme : un code à 6 chiffres ne se devine pas en 5 essais.
const MAX_ATTEMPTS: u32 = 5;
const MAX_REQUEST: usize = 16 * 1024;
const PAGE: &str = include_str!("pairing.html");

struct Session {
    code: String,
    attempts: u32,
    task: Option<JoinHandle<()>>,
}

#[derive(Default)]
pub struct Pairing(Arc<Mutex<Option<Session>>>);

#[derive(Serialize)]
pub struct Started {
    url: String,
    address: String,
    code: String,
    qr: String,
}

#[derive(Clone, Serialize)]
struct Received {
    name: String,
    server: String,
    username: String,
    password: String,
}

/// Adresse de l'appareil sur le réseau local (aucun paquet n'est envoyé).
fn local_ip() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:80").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    (!ip.is_loopback() && !ip.is_unspecified()).then_some(ip)
}

fn random_code() -> String {
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos()));
    format!("{:06}", hasher.finish() % 1_000_000)
}

/// Comparaison en temps constant.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn stop(sessions: &Mutex<Option<Session>>) {
    if let Some(mut session) = sessions.lock().ok().and_then(|mut s| s.take()) {
        if let Some(task) = session.task.take() {
            task.abort();
        }
    }
}

#[tauri::command]
pub async fn pairing_start(app: AppHandle, pairing: State<'_, Pairing>) -> Result<Started, String> {
    stop(&pairing.0);
    let ip = local_ip().ok_or("Aucun réseau local : connectez l'appareil au Wi-Fi.")?;
    let listener = TcpListener::bind("0.0.0.0:0").await.map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let code = random_code();
    let address = format!("http://{ip}:{port}");
    let url = format!("{address}/?c={code}");
    let qr = QrCode::new(url.as_bytes())
        .map_err(|e| e.to_string())?
        .render::<svg::Color<'_>>()
        .quiet_zone(true)
        .min_dimensions(240, 240)
        .dark_color(svg::Color("#0b0d12"))
        .light_color(svg::Color("#ffffff"))
        .build();

    let sessions = pairing.0.clone();
    *sessions.lock().map_err(|_| "état")? = Some(Session { code: code.clone(), attempts: 0, task: None });
    let task = tokio::spawn({
        let sessions = sessions.clone();
        async move {
            while let Ok((stream, _)) = listener.accept().await {
                tokio::spawn(handle(stream, app.clone(), sessions.clone()));
            }
        }
    });
    if let Some(session) = sessions.lock().map_err(|_| "état")?.as_mut() {
        session.task = Some(task);
    }
    Ok(Started { url, address, code, qr })
}

#[tauri::command]
pub fn pairing_stop(pairing: State<'_, Pairing>) {
    stop(&pairing.0);
}

async fn respond(stream: &mut TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes()).await;
}

fn page(state: &str, message: &str) -> String {
    PAGE.replace("{{state}}", state).replace("{{message}}", message)
}

async fn handle(mut stream: TcpStream, app: AppHandle, sessions: Arc<Mutex<Option<Session>>>) {
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 4096];
    // Lit l'en-tête puis le corps annoncé, sans dépasser MAX_REQUEST ni attendre indéfiniment.
    let request = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let read = stream.read(&mut chunk).await.ok()?;
            if read == 0 {
                return None;
            }
            buffer.extend_from_slice(&chunk[..read]);
            if buffer.len() > MAX_REQUEST {
                return None;
            }
            let text = String::from_utf8_lossy(&buffer);
            if let Some(end) = text.find("\r\n\r\n") {
                let length = text[..end]
                    .lines()
                    .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                    .unwrap_or(0);
                if buffer.len() >= end + 4 + length {
                    return Some((text[..end].to_string(), text[end + 4..end + 4 + length].to_string()));
                }
            }
        }
    })
    .await
    .ok()
    .flatten();
    let Some((head, body)) = request else { return };
    let line = head.lines().next().unwrap_or_default();
    let mut parts = line.split_whitespace();
    let (method, path) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default());

    match (method, path.split('?').next().unwrap_or_default()) {
        ("GET", "/") => respond(&mut stream, "200 OK", &page("form", "")).await,
        ("POST", "/send") => {
            let field = |name: &str| {
                url::form_urlencoded::parse(body.as_bytes())
                    .find(|(k, _)| k == name)
                    .map(|(_, v)| v.trim().to_string())
                    .unwrap_or_default()
            };
            // Vérifie le code ; trop d'erreurs ferment le serveur.
            let verdict = {
                let Ok(mut guard) = sessions.lock() else { return };
                match guard.as_mut() {
                    None => Err("Cet appairage est terminé. Rouvrez l'écran d'ajout sur la TV."),
                    Some(session) if same(&session.code, &field("c")) => Ok(()),
                    Some(session) => {
                        session.attempts += 1;
                        Err(if session.attempts >= MAX_ATTEMPTS { "Trop d'essais : rouvrez l'écran d'ajout sur la TV." } else { "Code incorrect." })
                    }
                }
            };
            let too_many = sessions.lock().ok().and_then(|g| g.as_ref().map(|s| s.attempts >= MAX_ATTEMPTS)).unwrap_or(false);
            match verdict {
                // Un lien M3U complet suffit : l'application en extrait l'utilisateur et le mot de passe.
                Ok(()) if !field("server").is_empty() && ((!field("username").is_empty() && !field("password").is_empty()) || field("server").contains("password=")) => {
                    let received = Received { name: field("name"), server: field("server"), username: field("username"), password: field("password") };
                    let _ = app.emit("pairing", received);
                    respond(&mut stream, "200 OK", &page("done", "C'est envoyé ! Continuez sur la TV.")).await;
                    stop(&sessions);
                }
                Ok(()) => respond(&mut stream, "400 Bad Request", &page("form", "Remplissez le serveur, l'utilisateur et le mot de passe.")).await,
                Err(message) => {
                    respond(&mut stream, "403 Forbidden", &page(if too_many { "done" } else { "form" }, message)).await;
                    if too_many {
                        stop(&sessions);
                    }
                }
            }
        }
        _ => respond(&mut stream, "404 Not Found", "").await,
    }
}
