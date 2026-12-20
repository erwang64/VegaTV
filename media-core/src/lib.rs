//! Convertisseur de VegaTV, appelé depuis `src/media/core.ts`.
//!
//! Une instance WebAssembly = une lecture. JavaScript écrit dans le tampon d'entrée,
//! appelle une fonction, puis lit les tampons de sortie.

mod audio;
mod mkv;
mod mp4;
mod ts;

use std::cell::RefCell;

#[derive(Default)]
struct State {
    input: Vec<u8>,
    ts: ts::TsConverter,
    mkv: mkv::Mkv,
    /// Flux TS ou vidéo, puis son, puis texte.
    video: Vec<u8>,
    audio: Vec<u8>,
    text: String,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::default();
}

fn with<T>(action: impl FnOnce(&mut State) -> T) -> T {
    STATE.with_borrow_mut(action)
}

impl State {
    fn mkv(&mut self, action: impl FnOnce(&mut mkv::Mkv, &[u8], &mut mkv::Output)) {
        let mut out = mkv::Output::default();
        action(&mut self.mkv, &self.input, &mut out);
        self.video = out.video;
        self.audio = out.audio;
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn input(length: usize) -> *mut u8 {
    with(|s| {
        s.input.resize(length, 0);
        s.input.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn output(index: u32) -> *const u8 {
    with(|s| match index {
        0 => s.video.as_ptr(),
        1 => s.audio.as_ptr(),
        _ => s.text.as_ptr(),
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn output_length(index: u32) -> usize {
    with(|s| match index {
        0 => s.video.len(),
        1 => s.audio.len(),
        _ => s.text.len(),
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn ts_push() {
    with(|s| {
        s.video.clear();
        s.ts.push(&s.input, &mut s.video);
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn mkv_push() {
    with(|s| s.mkv(|mkv, input, out| mkv.push(input, out)));
}

#[unsafe(no_mangle)]
pub extern "C" fn mkv_finish() {
    with(|s| s.mkv(|mkv, _, out| mkv.finish(out)));
}

#[unsafe(no_mangle)]
pub extern "C" fn mkv_seek(position: f64) {
    with(|s| s.mkv.seek(position as u64));
}

/// 1 si l'index est complet.
#[unsafe(no_mangle)]
pub extern "C" fn mkv_load_cues() -> u32 {
    with(|s| u32::from(s.mkv.load_cues(&s.input)))
}

/// Position du point d'accès avant `time`, ou -1 sans index.
#[unsafe(no_mangle)]
pub extern "C" fn mkv_cue(time: f64) -> f64 {
    with(|s| s.mkv.cue(time).map_or(-1.0, |p| p as f64))
}

/// Description du fichier, en JSON. 0 tant qu'elle n'est pas connue.
#[unsafe(no_mangle)]
pub extern "C" fn mkv_info() -> u32 {
    with(|s| {
        let mkv = &s.mkv;
        let cues = mkv.cues_position.filter(|_| !mkv.has_cues()).map_or("null".into(), |p| p.to_string());
        s.text = format!(
            r#"{{"convertible":{},"video":{:?},"audio":{:?},"duration":{},"cues":{}}}"#,
            mkv.convertible(),
            mkv.video_codec(),
            mkv.audio_codec(),
            mkv.duration,
            cues
        );
        u32::from(mkv.ready)
    })
}
