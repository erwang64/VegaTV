#[cfg(target_os = "android")]
mod android_update;
mod history;
mod net;
mod pairing;
mod playlist;
mod proxy;
mod stream;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .manage(stream::Streams::default())
        .manage(pairing::Pairing::default())
        .register_asynchronous_uri_scheme_protocol("vegastream", |_ctx, request, responder| {
            tauri::async_runtime::spawn(async move { responder.respond(proxy::relay(request).await) });
        });

    // Bureau : mise à jour par le plugin officiel, depuis les releases GitHub.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            playlist::download,
            playlist::write_cache,
            playlist::read_cache,
            playlist::delete_cache,
            history::read_history,
            history::write_history,
            history::delete_history,
            stream::stream_open,
            stream::stream_read,
            stream::stream_close,
            pairing::pairing_start,
            pairing::pairing_stop
        ]);

    // Android : l'APK de la release est téléchargé puis confié à l'installateur du système.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android_update::init()).invoke_handler(tauri::generate_handler![
            playlist::download,
            playlist::write_cache,
            playlist::read_cache,
            playlist::delete_cache,
            history::read_history,
            history::write_history,
            history::delete_history,
            stream::stream_open,
            stream::stream_read,
            stream::stream_close,
            pairing::pairing_start,
            pairing::pairing_stop,
        android_update::download_update,
        android_update::install_update
    ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
