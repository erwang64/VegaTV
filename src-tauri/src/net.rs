//! Client HTTP commun aux flux. Sans User-Agent, beaucoup de serveurs IPTV refusent
//! les films (HTTP 500 ou 403) tout en servant le direct.

use std::sync::OnceLock;
use std::time::Duration;

use tauri_plugin_http::reqwest;

/// Notre nom d'abord ; certains serveurs n'acceptent que les lecteurs connus, comme VLC.
const AGENTS: [&str; 2] = ["VegaTV/0.1", "VLC/3.0.21 LibVLC/3.0.21"];

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(30))
            .build()
            .expect("client HTTP")
    })
}

/// Requête GET, avec Range si demandé. Réessaie avec un autre User-Agent si le serveur refuse.
/// Les erreurs ne reprennent jamais l'URL : elle contient le mot de passe.
pub async fn get(url: &str, range: Option<String>) -> Result<reqwest::Response, String> {
    let mut last = None;
    for agent in AGENTS {
        let mut request = client().get(url).header("User-Agent", agent);
        if let Some(range) = &range {
            request = request.header("Range", range);
        }
        let response = request.send().await.map_err(|_| "connexion".to_string())?;
        if response.status().is_success() {
            return Ok(response);
        }
        last = Some(response);
    }
    Ok(last.expect("au moins un essai"))
}

/// Début du texte d'une réponse refusée, pour comprendre la cause.
pub async fn reason(response: reqwest::Response) -> String {
    let text = response.text().await.unwrap_or_default();
    let text: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    text.chars().take(160).collect()
}
