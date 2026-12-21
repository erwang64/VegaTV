mod history;
mod net;
mod playlist;
mod proxy;
mod stream;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_http::init())
        .manage(stream::Streams::default())
        .register_asynchronous_uri_scheme_protocol("vegastream", |_ctx, request, responder| {
            tauri::async_runtime::spawn(
                async move { responder.respond(proxy::relay(request).await) },
            );
        })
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
            stream::stream_close
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
