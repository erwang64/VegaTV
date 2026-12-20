//! Lecture d'un MKV au fil du téléchargement : l'image est recopiée telle quelle, le son Dolby est converti.

use std::cmp::Reverse;
use std::collections::{BinaryHeap, VecDeque};

use crate::audio::{AAC_FRAME, AacFrame, Converter};
use crate::mp4::{self, Sample, Video};

const SEGMENT: u32 = 0x1853_8067;
const CLUSTER: u32 = 0x1F43_B675;
const CUES: u32 = 0x1C53_BB6B;
const VIDEO_CLOCK: f64 = 90_000.0;
/// Nombre d'images à connaître d'avance pour retrouver l'ordre de décodage.
const REORDER: usize = 8;
/// Les éléments utiles sont bien plus petits ; au-delà, le fichier est abîmé.
const MAX_ELEMENT: u64 = 64 << 20;

#[derive(Clone, Default)]
struct Track {
    number: u64,
    kind: u64,
    codec: String,
    config: Vec<u8>,
    prefix: Vec<u8>,
    readable: bool,
    default: bool,
    width: u64,
    height: u64,
    frame_duration: f64,
}

impl Track {
    fn dolby(&self) -> bool {
        self.readable && (self.codec.starts_with("A_AC3") || self.codec.starts_with("A_EAC3"))
    }
    fn native(&self) -> bool {
        ["A_AAC", "A_OPUS", "A_VORBIS", "A_FLAC", "A_MPEG", "A_PCM"].iter().any(|c| self.codec.starts_with(c))
    }
}

pub struct Mkv {
    buffer: Vec<u8>,
    /// Position dans le fichier du début de `buffer`.
    position: u64,
    skip: u64,
    /// Après un saut : chercher le prochain groupe d'images.
    resync: bool,
    segment: u64,
    scale: f64,
    pub duration: f64,
    pub cues_position: Option<u64>,
    cues: Vec<(f64, u64)>,
    tracks: Vec<Track>,
    pub ready: bool,
    video: Option<Track>,
    audio: Option<Track>,
    cluster: f64,
    converter: Converter,
    /// Temps de la première image clé ; tout ce qui précède est ignoré.
    key: Option<i64>,
    pending: VecDeque<(i64, bool, Vec<u8>)>,
    times: BinaryHeap<Reverse<i64>>,
    ordered: Option<Sample>,
    last_decode: i64,
    sequence: u32,
    audio_rate: Option<u32>,
    video_header_sent: bool,
}

impl Default for Mkv {
    fn default() -> Self {
        Self {
            buffer: Vec::new(),
            position: 0,
            skip: 0,
            resync: false,
            segment: 0,
            scale: 1e-3,
            duration: 0.0,
            cues_position: None,
            cues: Vec::new(),
            tracks: Vec::new(),
            ready: false,
            video: None,
            audio: None,
            cluster: 0.0,
            converter: Converter::new(false),
            key: None,
            pending: VecDeque::new(),
            times: BinaryHeap::new(),
            ordered: None,
            last_decode: i64::MIN,
            sequence: 0,
            audio_rate: None,
            video_header_sent: false,
        }
    }
}

#[derive(Default)]
pub struct Output {
    pub video: Vec<u8>,
    pub audio: Vec<u8>,
}

impl Mkv {
    pub fn push(&mut self, data: &[u8], out: &mut Output) {
        let skipped = self.skip.min(data.len() as u64);
        self.skip -= skipped;
        self.position += skipped;
        self.buffer.extend_from_slice(&data[skipped as usize..]);
        let buffer = std::mem::take(&mut self.buffer);
        let mut at = 0;
        let mut video = Vec::new();
        let mut audio = Vec::new();
        loop {
            if self.resync {
                match find_cluster(&buffer[at..]) {
                    Some(offset) => {
                        at += offset;
                        self.resync = false;
                    }
                    None => {
                        at = at.max(buffer.len().saturating_sub(32));
                        break;
                    }
                }
            }
            let Some((id, size, header)) = element(&buffer[at..]) else { break };
            let payload = at + header;
            match id {
                SEGMENT => {
                    self.segment = self.position + payload as u64;
                    at = payload;
                    continue;
                }
                CLUSTER => {
                    at = payload;
                    continue;
                }
                _ => {}
            }
            let Some(size) = size.filter(|s| *s < MAX_ELEMENT || !wanted(id)) else {
                self.resync = true;
                at += 1;
                continue;
            };
            let end = payload as u64 + size;
            if !wanted(id) {
                if end > buffer.len() as u64 {
                    self.skip = end - buffer.len() as u64;
                    at = buffer.len();
                    break;
                }
                at = end as usize;
                continue;
            }
            if end > buffer.len() as u64 {
                break;
            }
            let body = &buffer[payload..end as usize];
            match id {
                0xE7 => self.cluster = number(body) as f64 * self.scale,
                0xA3 => self.block(body, None, &mut video, &mut audio),
                0xA0 => self.block_group(body, &mut video, &mut audio),
                CUES => self.read_cues(body),
                _ => self.metadata(id, body),
            }
            at = end as usize;
        }
        self.buffer = buffer[at..].to_vec();
        self.position += at as u64;
        // La suite du fichier a été sautée : la position avance d'autant au prochain envoi.
        self.write(video, audio, out);
    }

    fn metadata(&mut self, id: u32, body: &[u8]) {
        match id {
            // SeekHead : où se trouve l'index
            0x114D_9B74 => {
                for (_, seek) in children(body).filter(|(id, _)| *id == 0x4DBB) {
                    let target = find(seek, 0x53AB).map(number);
                    if target == Some(u64::from(CUES)) && let Some(position) = find(seek, 0x53AC) {
                        self.cues_position = Some(self.segment + number(position));
                    }
                }
            }
            // Info
            0x1549_A966 => {
                self.scale = find(body, 0x2A_D7B1).map_or(1e-3, |v| number(v) as f64 / 1e9);
                self.duration = find(body, 0x4489).map_or(0.0, float) * self.scale;
            }
            // Tracks
            0x1654_AE6B => {
                self.tracks = children(body).filter(|(id, _)| *id == 0xAE).map(|(_, t)| track(t)).collect();
                self.video = self.tracks.iter().find(|t| t.kind == 1).cloned();
                let audio = || self.tracks.iter().filter(|t| t.kind == 2);
                let main = audio().find(|t| t.default).or_else(|| audio().next());
                self.audio = match main {
                    Some(t) if t.dolby() || t.native() => Some(t.clone()),
                    // Piste principale illisible (DTS…) : une autre piste Dolby fera l'affaire.
                    _ => audio().find(|t| t.dolby()).or(main).cloned(),
                };
                self.ready = true;
            }
            _ => {}
        }
    }

    /// Ce fichier a-t-il besoin de nous, et savons-nous le lire ?
    pub fn convertible(&self) -> bool {
        self.audio.as_ref().is_some_and(Track::dolby) && !self.video_codec().is_empty()
    }

    pub fn audio_codec(&self) -> &str {
        self.audio.as_ref().map_or("", |t| &t.codec)
    }

    pub fn video_codec(&self) -> String {
        let Some(track) = self.video.as_ref().filter(|t| t.readable) else { return String::new() };
        let c = &track.config;
        match track.codec.as_str() {
            "V_MPEG4/ISO/AVC" if c.len() > 6 => format!("avc1.{:02x}{:02x}{:02x}", c[1], c[2], c[3]),
            "V_MPEGH/ISO/HEVC" if c.len() > 22 => {
                let space = ["", "A", "B", "C"][usize::from(c[1] >> 6)];
                let compatibility = u32::from_be_bytes([c[2], c[3], c[4], c[5]]).reverse_bits();
                let tier = if c[1] & 0x20 != 0 { 'H' } else { 'L' };
                let mut constraints = &c[6..12];
                while let [rest @ .., 0] = constraints {
                    constraints = rest;
                }
                let constraints: String = constraints.iter().map(|b| format!(".{b:X}")).collect();
                format!("hvc1.{space}{}.{compatibility:X}.{tier}{}{constraints}", c[1] & 0x1F, c[12])
            }
            _ => String::new(),
        }
    }

    /// Prépare la lecture à partir d'une autre position du fichier.
    pub fn seek(&mut self, position: u64) {
        self.buffer.clear();
        self.position = position;
        self.skip = 0;
        self.resync = true;
        self.converter = Converter::new(false);
        self.key = None;
        self.pending.clear();
        self.times.clear();
        self.ordered = None;
        self.last_decode = i64::MIN;
    }

    /// Lit l'index s'il est complet dans `data` (contenu du fichier à partir de `cues_position`).
    pub fn load_cues(&mut self, data: &[u8]) -> bool {
        let Some((CUES, Some(size), header)) = element(data) else { return false };
        let Some(body) = data.get(header..header + size as usize) else { return false };
        self.read_cues(body);
        true
    }

    fn read_cues(&mut self, body: &[u8]) {
        let video = self.video.as_ref().map(|t| t.number);
        self.cues = children(body)
            .filter(|(id, _)| *id == 0xBB)
            .filter_map(|(_, point)| {
                let time = number(find(point, 0xB3)?) as f64 * self.scale;
                children(point)
                    .filter(|(id, _)| *id == 0xB7)
                    .find(|(_, p)| video.is_none() || find(p, 0xF7).map(number) == video)
                    .and_then(|(_, p)| Some((time, self.segment + number(find(p, 0xF1)?))))
            })
            .collect();
        self.cues.sort_by(|a, b| a.0.total_cmp(&b.0));
    }

    pub fn has_cues(&self) -> bool {
        !self.cues.is_empty()
    }

    /// Position du dernier point d'accès avant `time` (secondes).
    pub fn cue(&self, time: f64) -> Option<u64> {
        self.cues.iter().rev().find(|(t, _)| *t <= time).or(self.cues.first()).map(|(_, p)| *p)
    }

    fn block_group(&mut self, body: &[u8], video: &mut Vec<Sample>, audio: &mut Vec<AacFrame>) {
        if let Some(block) = find(body, 0xA1) {
            self.block(block, Some(find(body, 0xFB).is_none()), video, audio);
        }
    }

    fn block(&mut self, body: &[u8], key: Option<bool>, video: &mut Vec<Sample>, audio: &mut Vec<AacFrame>) {
        let Some((track, length)) = variable(body) else { return };
        let Some([t0, t1, flags]) = body.get(length..length + 3) else { return };
        let time = self.cluster + f64::from(i16::from_be_bytes([*t0, *t1])) * self.scale;
        let Some(frames) = laces(&body[length + 3..], *flags >> 1 & 3) else { return };

        if let Some(current) = self.audio.as_ref().filter(|t| t.number == track && t.dolby()) {
            for (index, frame) in frames.into_iter().enumerate() {
                let data = [&current.prefix[..], frame].concat();
                self.converter.push(&data, (index == 0).then_some(time), audio);
            }
        } else if let Some(current) = self.video.as_ref().filter(|t| t.number == track) {
            let key = key.unwrap_or(flags & 0x80 != 0);
            let present = (time * VIDEO_CLOCK).round() as i64;
            let first = match self.key {
                Some(first) => first,
                None if key => *self.key.insert(present),
                None => return,
            };
            // Images rattachées à celles d'avant le saut : indécodables.
            if present < first {
                return;
            }
            let data = [&current.prefix[..], &frames.concat()].concat();
            self.pending.push_back((present, key, data));
            self.times.push(Reverse(present));
            if self.pending.len() > REORDER {
                self.order(video);
            }
        }
    }

    /// Le MKV ne donne que l'instant d'affichage. L'ordre de décodage s'en déduit :
    /// la n-ième image reçue prend le n-ième plus petit instant.
    fn order(&mut self, video: &mut Vec<Sample>) {
        let (Some((present, key, data)), Some(Reverse(time))) = (self.pending.pop_front(), self.times.pop()) else { return };
        let decode = time.max(self.last_decode.saturating_add(1));
        self.last_decode = decode;
        let default = self.video.as_ref().map_or(0.04, |t| t.frame_duration) * VIDEO_CLOCK;
        let sample = Sample { decode, present, duration: default as u32, key, data };
        if let Some(mut previous) = self.ordered.replace(sample) {
            previous.duration = (decode - previous.decode) as u32;
            video.push(previous);
        }
    }

    /// Fin du fichier : vide les files d'attente.
    pub fn finish(&mut self, out: &mut Output) {
        let (mut video, mut audio) = (Vec::new(), Vec::new());
        while !self.pending.is_empty() {
            self.order(&mut video);
        }
        video.extend(self.ordered.take());
        self.converter.finish(&mut audio);
        self.write(video, audio, out);
    }

    fn write(&mut self, video: Vec<Sample>, audio: Vec<AacFrame>, out: &mut Output) {
        if let Some(track) = self.video.as_ref().filter(|_| !video.is_empty()) {
            if !self.video_header_sent {
                self.video_header_sent = true;
                let description = Video {
                    hevc: track.codec.contains("HEVC"),
                    config: &track.config,
                    width: track.width as u16,
                    height: track.height as u16,
                };
                out.video.extend(mp4::video_header(&description, VIDEO_CLOCK as u32));
            }
            mp4::fragment(&mut self.sequence, &video, &mut out.video);
        }
        let mut samples: Vec<Sample> = Vec::new();
        for frame in audio {
            if self.audio_rate != Some(frame.sample_rate) {
                mp4::fragment(&mut self.sequence, &std::mem::take(&mut samples), &mut out.audio);
                self.audio_rate = Some(frame.sample_rate);
                out.audio.extend(mp4::audio_header(frame.sample_rate));
            }
            if samples.last().is_some_and(|s| s.decode + AAC_FRAME != frame.time) {
                mp4::fragment(&mut self.sequence, &std::mem::take(&mut samples), &mut out.audio);
            }
            if frame.time >= 0 {
                samples.push(Sample { decode: frame.time, present: frame.time, duration: AAC_FRAME as u32, key: true, data: frame.data });
            }
        }
        mp4::fragment(&mut self.sequence, &samples, &mut out.audio);
    }
}

fn wanted(id: u32) -> bool {
    matches!(id, 0xE7 | 0xA3 | 0xA0 | CUES | 0x114D_9B74 | 0x1549_A966 | 0x1654_AE6B)
}

/// Un identifiant de groupe suivi d'un premier enfant plausible (instant, CRC, position, taille précédente).
fn find_cluster(data: &[u8]) -> Option<usize> {
    data.windows(4).enumerate().filter(|(_, w)| *w == CLUSTER.to_be_bytes()).map(|(i, _)| i).find(|i| {
        element(&data[*i..]).is_some_and(|(_, _, header)| {
            data.get(i + header).is_none_or(|b| matches!(b, 0xE7 | 0xBF | 0xA7 | 0xAB | 0xEC))
        })
    })
}

/// Entier de taille variable, marqueur retiré.
fn variable(data: &[u8]) -> Option<(u64, usize)> {
    let length = data.first()?.leading_zeros() as usize + 1;
    let bytes = data.get(..length).filter(|_| length <= 8)?;
    let value = number(bytes);
    Some((value & !(1u64 << (7 * length)), length))
}

/// (identifiant, taille si connue, longueur de l'en-tête)
fn element(data: &[u8]) -> Option<(u32, Option<u64>, usize)> {
    let length = (data.first()?.leading_zeros() as usize + 1).min(4);
    let id = number(data.get(..length)?) as u32;
    let (size, size_length) = variable(&data[length..]).or_else(|| {
        // Octet nul : en-tête invalide, à distinguer d'un en-tête incomplet.
        (data.len() > length && data[length] == 0).then_some((u64::MAX, 1))
    })?;
    let unknown = size == (1u64 << (7 * size_length)) - 1 || size == u64::MAX;
    Some((id, (!unknown).then_some(size), length + size_length))
}

fn children(mut data: &[u8]) -> impl Iterator<Item = (u32, &[u8])> {
    std::iter::from_fn(move || {
        let (id, size, header) = element(data)?;
        let end = header.checked_add(size? as usize)?;
        let body = data.get(header..end)?;
        data = &data[end..];
        Some((id, body))
    })
}

fn find(data: &[u8], wanted: u32) -> Option<&[u8]> {
    children(data).find(|(id, _)| *id == wanted).map(|(_, body)| body)
}

fn number(data: &[u8]) -> u64 {
    data.iter().fold(0, |n, b| n << 8 | u64::from(*b))
}

fn float(data: &[u8]) -> f64 {
    match data.len() {
        4 => f64::from(f32::from_bits(number(data) as u32)),
        8 => f64::from_bits(number(data)),
        _ => 0.0,
    }
}

fn track(body: &[u8]) -> Track {
    let value = |id| find(body, id).map(number);
    let mut track = Track {
        number: value(0xD7).unwrap_or(0),
        kind: value(0x83).unwrap_or(0),
        codec: find(body, 0x86).map(|c| String::from_utf8_lossy(c).trim_end_matches('\0').to_string()).unwrap_or_default(),
        config: find(body, 0x63A2).unwrap_or(&[]).to_vec(),
        prefix: Vec::new(),
        readable: true,
        default: value(0x88) != Some(0),
        width: 0,
        height: 0,
        frame_duration: value(0x23_E383).map_or(0.04, |n| n as f64 / 1e9),
    };
    if let Some(video) = find(body, 0xE0) {
        track.width = find(video, 0xB0).map_or(0, number);
        track.height = find(video, 0xBA).map_or(0, number);
    }
    for (_, encoding) in find(body, 0x6D80).into_iter().flat_map(children).filter(|(id, _)| *id == 0x6240) {
        // Seule la compression « en-tête retiré » est gérée ; c'est la seule courante pour le son et l'image.
        match find(encoding, 0x5034) {
            Some(c) if find(c, 0x4254).map_or(0, number) == 3 => track.prefix = find(c, 0x4255).unwrap_or(&[]).to_vec(),
            _ => track.readable = false,
        }
    }
    track
}

/// Sépare les trames regroupées dans un même bloc.
fn laces(data: &[u8], mode: u8) -> Option<Vec<&[u8]>> {
    if mode == 0 {
        return Some(vec![data]);
    }
    let count = usize::from(*data.first()?) + 1;
    let mut at = 1;
    let mut sizes: Vec<usize> = Vec::new();
    match mode {
        2 => sizes = vec![(data.len() - 1) / count; count - 1],
        1 => {
            for _ in 1..count {
                let mut size = 0;
                loop {
                    let byte = *data.get(at)?;
                    at += 1;
                    size += usize::from(byte);
                    if byte != 255 {
                        break;
                    }
                }
                sizes.push(size);
            }
        }
        _ => {
            let mut size = 0i64;
            for index in 1..count {
                let (value, length) = variable(data.get(at..)?)?;
                at += length;
                let bias = (1i64 << (7 * length - 1)) - 1;
                size = if index == 1 { value as i64 } else { size + value as i64 - bias };
                sizes.push(usize::try_from(size).ok()?);
            }
        }
    }
    let mut frames = Vec::with_capacity(count);
    for size in sizes {
        frames.push(data.get(at..at.checked_add(size)?)?);
        at += size;
    }
    frames.push(data.get(at..)?);
    Some(frames)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn el(id: u32, body: &[u8]) -> Vec<u8> {
        let mut out: Vec<u8> = id.to_be_bytes().into_iter().skip_while(|b| *b == 0).collect();
        out.extend((1u64 << 56 | body.len() as u64).to_be_bytes());
        out.extend(body);
        out
    }
    fn int(id: u32, value: u64) -> Vec<u8> {
        el(id, &value.to_be_bytes())
    }
    fn block(track: u8, time: i16, flags: u8, data: &[u8]) -> Vec<u8> {
        let [a, b] = time.to_be_bytes();
        el(0xA3, &[&[0x80 | track, a, b, flags][..], data].concat())
    }

    /// 10 groupes d'une seconde : 25 images (avec images B) et le son Dolby.
    fn file() -> (Vec<u8>, Vec<u64>) {
        let sound = crate::ts::tests::tone("ac3", 320);
        let avcc = [1, 0x64, 0, 0x28, 0xFF, 0xE1, 0, 0, 0];
        let video = [int(0xD7, 1), int(0x83, 1), el(0x86, b"V_MPEG4/ISO/AVC"), el(0x63A2, &avcc), el(0xE0, &[int(0xB0, 1920), int(0xBA, 800)].concat())];
        let strip = el(0x6D80, &el(0x6240, &el(0x5034, &[int(0x4254, 3), el(0x4255, &[0x0B, 0x77])].concat())));
        let audio = [int(0xD7, 2), int(0x83, 2), el(0x86, b"A_AC3"), strip];
        let mut body = el(0x1549_A966, &[int(0x2A_D7B1, 1_000_000), el(0x4489, &10_000f64.to_be_bytes())].concat());
        body.extend(el(0x1654_AE6B, &[el(0xAE, &video.concat()), el(0xAE, &audio.concat())].concat()));
        let mut clusters = Vec::new();
        for second in 0..10u64 {
            clusters.push(body.len() as u64);
            let mut cluster = int(0xE7, second * 1000);
            // Ordre de décodage : I0, puis P suivie de ses deux images B.
            let mut order = vec![0];
            (0..8).for_each(|g| order.extend([g * 3 + 3, g * 3 + 1, g * 3 + 2]));
            for (i, f) in order.iter().enumerate() {
                cluster.extend(block(1, f * 40, if i == 0 { 0x80 } else { 0 }, &[*f as u8; 50]));
            }
            for (i, frame) in sound.iter().enumerate().filter(|(i, _)| (*i as u64 * 32) / 1000 == second) {
                cluster.extend(block(2, (i as u64 * 32 - second * 1000) as i16, 0x80, &frame[2..]));
            }
            body.extend(el(CLUSTER, &cluster));
        }
        let cues: Vec<u8> = clusters
            .iter()
            .enumerate()
            .flat_map(|(s, p)| el(0xBB, &[int(0xB3, s as u64 * 1000), el(0xB7, &[int(0xF7, 1), int(0xF1, *p)].concat())].concat()))
            .collect();
        body.extend(el(CUES, &cues));
        let head = [el(0x1A45_DFA3, &[0; 5]), SEGMENT.to_be_bytes().to_vec(), vec![0x01, 255, 255, 255, 255, 255, 255, 255]].concat();
        let base = head.len() as u64;
        ([head, body].concat(), clusters.iter().map(|c| c + base).collect())
    }

    /// Images décrites par les fragments : (décodage, affichage, durée).
    fn samples(mp4: &[u8]) -> Vec<(i64, i64, i64)> {
        let word = |d: &[u8], i: usize| u32::from_be_bytes(d[i..i + 4].try_into().unwrap());
        fn atoms(mut d: &[u8]) -> Vec<(&[u8], &[u8])> {
            let mut r = Vec::new();
            while !d.is_empty() {
                let n = u32::from_be_bytes(d[..4].try_into().unwrap()) as usize;
                r.push((&d[4..8], &d[8..n]));
                d = &d[n..];
            }
            r
        }
        let mut result = Vec::new();
        for (_, moof) in atoms(mp4).into_iter().filter(|a| a.0 == b"moof") {
            let traf = atoms(moof)[1].1;
            let parts = atoms(traf);
            let mut decode = i64::from_be_bytes(parts[1].1[4..12].try_into().unwrap());
            let trun = parts[2].1;
            for i in 0..word(trun, 4) as usize {
                let at = 12 + i * 16;
                let duration = i64::from(word(trun, at));
                result.push((decode, decode + i64::from(word(trun, at + 12) as i32), duration));
                decode += duration;
            }
        }
        result
    }

    #[test]
    fn reads_whole_file_in_pieces() {
        let (data, clusters) = file();
        let (mut mkv, mut out) = (Mkv::default(), Output::default());
        data.chunks(613).for_each(|c| mkv.push(c, &mut out));
        mkv.finish(&mut out);
        assert!(mkv.convertible());
        assert_eq!(mkv.video_codec(), "avc1.640028");
        assert_eq!(mkv.duration, 10.0);
        assert_eq!(mkv.cue(4.5), Some(clusters[4]));

        let video = samples(&out.video);
        assert_eq!(video.len(), 250);
        assert!(video.windows(2).all(|w| w[0].0 < w[1].0), "ordre de décodage croissant");
        let mut shown: Vec<i64> = video.iter().map(|s| s.1).collect();
        assert_eq!(shown[..4], [0, 3 * 3600, 3600, 2 * 3600]);
        shown.sort_unstable();
        assert!(shown.iter().enumerate().all(|(i, t)| *t == i as i64 * 3600), "chaque image à son instant");

        let audio = samples(&out.audio);
        assert_eq!(audio[0].0, 0);
        assert!(audio.windows(2).all(|w| w[1].0 - w[0].0 == 1024), "son continu");
        assert!((audio.last().unwrap().0 - 313 * 1536).abs() <= 2048);
    }

    #[test]
    fn seeks_with_and_without_index() {
        let (data, clusters) = file();
        for position in [clusters[6], clusters[5] + 100] {
            let (mut mkv, mut out) = (Mkv::default(), Output::default());
            mkv.push(&data[..2000], &mut out);
            mkv.seek(position);
            let mut out = Output::default();
            data[position as usize..].chunks(1000).for_each(|c| mkv.push(c, &mut out));
            mkv.finish(&mut out);
            assert_eq!(samples(&out.video)[0].1, 6 * 90_000);
            let start = samples(&out.audio)[0].0 as f64 / 48_000.0;
            assert!((6.0..6.1).contains(&start), "son à {start}");
        }
    }

    #[test]
    fn splits_laced_blocks() {
        let sizes = |data: &[u8], mode| laces(data, mode).unwrap().iter().map(|f| f.len()).collect::<Vec<_>>();
        assert_eq!(sizes(&[1, 0, 0, 0, 0], 2), [2, 2]);
        assert_eq!(sizes(&[2, 1, 2, 9, 9, 9, 9], 1), [1, 2, 1]);
        assert_eq!(sizes(&[2, 0x81, 0xC0, 9, 9, 9, 9], 3), [1, 2, 1]);
    }

    #[test]
    fn never_panics_on_damaged_files() {
        let (data, _) = file();
        for seed in 0..40usize {
            let mut damaged = data.clone();
            for i in (seed * 7..damaged.len()).step_by(97 + seed * 13) {
                damaged[i] = damaged[i].wrapping_mul(31).wrapping_add(seed as u8);
            }
            let mut mkv = Mkv::default();
            let mut out = Output::default();
            damaged.chunks(4096).for_each(|c| mkv.push(c, &mut out));
            mkv.finish(&mut out);
        }
    }
}
