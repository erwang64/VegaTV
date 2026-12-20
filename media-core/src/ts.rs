//! Flux MPEG-TS (chaînes en direct) : remplace le son Dolby par de l'AAC, laisse tout le reste intact.

use crate::audio::{AacFrame, Converter};

const PACKET: usize = 188;
const CLOCK: f64 = 90_000.0;
const AAC: u8 = 0x0F;
/// Le compteur d'horloge repart de zéro toutes les 26,5 heures.
const WRAP: f64 = (1u64 << 33) as f64 / CLOCK;
/// Écart son-image au-delà duquel l'horodatage du son est forcément faux.
const BROKEN_CLOCK: f64 = 10.0;
/// Dérive tolérée quand le son suit l'horloge de l'image.
const MAX_DRIFT: f64 = 0.12;

#[derive(Default)]
pub struct TsConverter {
    buffer: Vec<u8>,
    pmt_pid: Option<u16>,
    section: Vec<u8>,
    /// Paquets de la table en cours de réception, renvoyés tels quels s'il n'y a rien à convertir.
    held: Vec<u8>,
    audio: Option<Audio>,
    /// Pistes audio retirées de la table.
    dropped: Vec<u16>,
    pmt_counter: u8,
    /// Instant de la dernière image reçue.
    clock: Option<f64>,
}

struct Audio {
    pid: u16,
    converter: Converter,
    counter: u8,
    /// L'horodatage du son est inutilisable : il suit celui de l'image.
    follow: bool,
    drift: f64,
}

impl TsConverter {
    pub fn push(&mut self, data: &[u8], out: &mut Vec<u8>) {
        self.buffer.extend_from_slice(data);
        let buffer = std::mem::take(&mut self.buffer);
        let mut at = 0;
        while at + PACKET <= buffer.len() {
            let aligned = buffer[at] == 0x47 && buffer.get(at + PACKET).is_none_or(|b| *b == 0x47);
            if !aligned {
                at += 1;
                continue;
            }
            self.packet(&buffer[at..at + PACKET], out);
            at += PACKET;
        }
        self.buffer = buffer[at..].to_vec();
    }

    fn packet(&mut self, packet: &[u8], out: &mut Vec<u8>) {
        let start = packet[1] & 0x40 != 0;
        let pid = u16::from(packet[1] & 0x1F) << 8 | u16::from(packet[2]);
        let offset = if packet[3] & 0x20 != 0 { 5 + usize::from(packet[4]) } else { 4 };
        let payload = if packet[3] & 0x10 != 0 { packet.get(offset..).unwrap_or(&[]) } else { &[] };

        if pid == 0 {
            if start && let Some(pmt) = first_program(payload) {
                self.pmt_pid = Some(pmt);
            }
        } else if Some(pid) == self.pmt_pid {
            return self.pmt_packet(packet, payload, start, out);
        } else if self.dropped.contains(&pid) {
            return;
        } else if let Some(audio) = self.audio.as_mut().filter(|a| a.pid == pid) {
            let mut frames = Vec::new();
            match start.then(|| pes_payload(payload)).flatten() {
                Some((time, data)) => {
                    let time = audio.check(time, self.clock);
                    audio.converter.push(data, time, &mut frames);
                }
                None if start => {}
                None => audio.converter.push(payload, None, &mut frames),
            }
            for frame in frames {
                audio.write(&frame, out);
            }
            return;
        } else if start && payload.get(3).is_some_and(|id| id & 0xF0 == 0xE0) && let Some((Some(time), _)) = pes_payload(payload) {
            self.clock = Some(time);
        }
        out.extend_from_slice(packet);
    }

    fn pmt_packet(&mut self, packet: &[u8], payload: &[u8], start: bool, out: &mut Vec<u8>) {
        if start {
            self.section.clear();
            self.held.clear();
            let pointer = payload.first().map_or(0, |p| usize::from(*p) + 1);
            self.section.extend_from_slice(payload.get(pointer..).unwrap_or(&[]));
        } else {
            self.section.extend_from_slice(payload);
        }
        self.held.extend_from_slice(packet);
        if self.section.len() < 3 {
            return;
        }
        let length = 3 + (usize::from(self.section[1] & 0x0F) << 8 | usize::from(self.section[2]));
        if self.section.len() < length {
            return;
        }
        let section = self.section[..length].to_vec();
        let held = std::mem::take(&mut self.held);
        match self.rewrite(&section) {
            Some(rewritten) => {
                let mut body = vec![0];
                body.extend(rewritten);
                let pid = self.pmt_pid.unwrap_or(0);
                write_packets(&body, pid, &mut self.pmt_counter, 0xFF, out);
            }
            None => out.extend(held),
        }
        self.section.clear();
    }

    /// Table des pistes sans Dolby, ou `None` s'il n'y a rien à changer.
    fn rewrite(&mut self, section: &[u8]) -> Option<Vec<u8>> {
        let streams = streams(section)?;
        let dolby = streams.iter().find(|s| s.dolby).map(|s| s.pid);
        let aac = streams.iter().any(|s| matches!(s.kind, 0x0F | 0x11));
        let Some(dolby) = dolby else {
            self.audio = None;
            self.dropped.clear();
            return None;
        };
        // Si une piste AAC existe déjà, il suffit de retirer les pistes Dolby.
        let converted = (!aac).then_some(dolby);
        if self.audio.as_ref().map(|a| a.pid) != converted {
            self.audio = converted.map(|pid| Audio { pid, converter: Converter::new(true), counter: 0, follow: false, drift: 0.0 });
        }
        self.dropped.clear();

        let info = 12 + (usize::from(section[10] & 0x0F) << 8 | usize::from(section[11]));
        let mut result = section[..info].to_vec();
        for stream in &streams {
            if Some(stream.pid) == converted {
                result.extend([AAC, 0xE0 | (stream.pid >> 8) as u8, stream.pid as u8, 0xF0, 0]);
            } else if stream.dolby || (converted.is_some() && matches!(stream.kind, 0x03 | 0x04)) {
                self.dropped.push(stream.pid);
            } else {
                result.extend_from_slice(stream.raw);
            }
        }
        let length = result.len() + 4 - 3;
        result[1] = result[1] & 0xF0 | (length >> 8) as u8;
        result[2] = length as u8;
        let crc = crc32(&result);
        result.extend(crc.to_be_bytes());
        Some(result)
    }
}

/// Écart entre deux instants, en tenant compte du retour à zéro de l'horloge.
fn difference(a: f64, b: f64) -> f64 {
    (a - b + WRAP / 2.0).rem_euclid(WRAP) - WRAP / 2.0
}

impl Audio {
    /// Certains fournisseurs envoient un horodatage du son absurde (un simple compteur de trames) :
    /// le lecteur resterait figé. Le son et l'image arrivent ensemble, on s'aligne donc sur l'image.
    fn check(&mut self, time: Option<f64>, clock: Option<f64>) -> Option<f64> {
        let (Some(time), Some(clock)) = (time, clock) else { return time };
        self.follow |= difference(time, clock).abs() > BROKEN_CLOCK;
        if !self.follow {
            return Some(time);
        }
        let error = self.converter.expected().map_or(f64::MAX, |e| difference(clock, e));
        self.drift += (error.clamp(-1.0, 1.0) - self.drift) * 0.05;
        if error.abs() > 1.0 || self.drift.abs() > MAX_DRIFT {
            self.drift = 0.0;
            return Some(clock);
        }
        None
    }

    fn write(&mut self, frame: &AacFrame, out: &mut Vec<u8>) {
        let time = (frame.time as f64 / f64::from(frame.sample_rate) * CLOCK).round() as i64;
        let time = time.rem_euclid(1 << 33) as u64;
        let length = frame.data.len() + 8;
        let mut pes = vec![0, 0, 1, 0xC0, (length >> 8) as u8, length as u8, 0x80, 0x80, 5];
        pes.extend([
            0x21 | (time >> 29) as u8 & 0x0E,
            (time >> 22) as u8,
            0x01 | (time >> 14) as u8 & 0xFE,
            (time >> 7) as u8,
            0x01 | (time << 1) as u8,
        ]);
        pes.extend_from_slice(&frame.data);
        write_packets(&pes, self.pid, &mut self.counter, 0, out);
    }
}

/// Découpe `body` en paquets. `fill` complète le dernier ; 0 = par un champ d'adaptation (PES).
fn write_packets(body: &[u8], pid: u16, counter: &mut u8, fill: u8, out: &mut Vec<u8>) {
    for (index, chunk) in body.chunks(PACKET - 4).enumerate() {
        let start = if index == 0 { 0x40 } else { 0 };
        let missing = PACKET - 4 - chunk.len();
        let adaptation = fill == 0 && missing > 0;
        out.extend([0x47, start | (pid >> 8) as u8, pid as u8, if adaptation { 0x30 } else { 0x10 } | *counter]);
        *counter = (*counter + 1) & 0x0F;
        if adaptation {
            out.push((missing - 1) as u8);
            if missing > 1 {
                out.push(0);
                out.extend(std::iter::repeat_n(0xFF, missing - 2));
            }
        }
        out.extend_from_slice(chunk);
        if !adaptation {
            out.extend(std::iter::repeat_n(fill, missing));
        }
    }
}

fn first_program(payload: &[u8]) -> Option<u16> {
    let section = payload.get(1 + usize::from(*payload.first()?)..)?;
    let length = 3 + (usize::from(section.get(1)? & 0x0F) << 8 | usize::from(*section.get(2)?));
    let end = length.min(section.len()).checked_sub(4)?;
    section
        .get(8..end)?
        .chunks_exact(4)
        .find(|p| p[0] != 0 || p[1] != 0)
        .map(|p| u16::from(p[2] & 0x1F) << 8 | u16::from(p[3]))
}

struct Stream<'a> {
    kind: u8,
    pid: u16,
    dolby: bool,
    raw: &'a [u8],
}

fn streams(section: &[u8]) -> Option<Vec<Stream<'_>>> {
    if *section.first()? != 2 {
        return None;
    }
    let end = section.len().checked_sub(4)?;
    let mut at = 12 + (usize::from(section.get(10)? & 0x0F) << 8 | usize::from(*section.get(11)?));
    let mut result = Vec::new();
    while at + 5 <= end {
        let info = usize::from(section[at + 3] & 0x0F) << 8 | usize::from(section[at + 4]);
        let raw = section.get(at..at + 5 + info).filter(|_| at + 5 + info <= end)?;
        result.push(Stream {
            kind: raw[0],
            pid: u16::from(raw[1] & 0x1F) << 8 | u16::from(raw[2]),
            dolby: matches!(raw[0], 0x81 | 0x87) || (raw[0] == 0x06 && has_dolby_descriptor(&raw[5..])),
            raw,
        });
        at += raw.len();
    }
    Some(result)
}

/// En Europe (DVB), le Dolby est une piste « privée » signalée par un descripteur.
fn has_dolby_descriptor(mut info: &[u8]) -> bool {
    while let [tag, length, rest @ ..] = info {
        let Some(body) = rest.get(..usize::from(*length)) else { return false };
        if matches!(tag, 0x6A | 0x7A) || (*tag == 5 && (body.starts_with(b"AC-3") || body.starts_with(b"EAC3"))) {
            return true;
        }
        info = &rest[body.len()..];
    }
    false
}

/// Horodatage (secondes) et contenu d'un PES.
fn pes_payload(pes: &[u8]) -> Option<(Option<f64>, &[u8])> {
    if pes.get(..3)? != [0, 0, 1] {
        return None;
    }
    let data = pes.get(9 + usize::from(*pes.get(8)?)..)?;
    let time = (pes[7] & 0x80 != 0 && pes.len() >= 14).then(|| {
        let p = |i: usize| u64::from(pes[i]);
        let ticks = (p(9) >> 1 & 7) << 30 | p(10) << 22 | (p(11) >> 1) << 15 | p(12) << 7 | p(13) >> 1;
        ticks as f64 / CLOCK
    });
    Some((time, data))
}

fn crc32(data: &[u8]) -> u32 {
    data.iter().fold(0xFFFF_FFFF, |crc, byte| {
        (0..8).fold(crc ^ u32::from(*byte) << 24, |crc, _| if crc >> 31 == 1 { crc << 1 ^ 0x04C1_1DB7 } else { crc << 1 })
    })
}

#[cfg(test)]
pub mod tests {
    use super::*;

    fn section(body: &[u8]) -> Vec<u8> {
        let length = body.len() + 4;
        let mut s = vec![body[0], 0xB0 | (length >> 8) as u8, length as u8];
        s.extend(&body[1..]);
        s[2] = (s.len() + 4 - 3) as u8;
        let crc = crc32(&s);
        s.extend(crc.to_be_bytes());
        s
    }

    fn table(pid: u16, body: &[u8], out: &mut Vec<u8>) {
        let mut data = vec![0];
        data.extend(section(body));
        write_packets(&data, pid, &mut 0, 0xFF, out);
    }

    /// Flux TS avec une fausse piste vidéo et le son donné (un PES par trame).
    fn stream(kind: &[u8], frames: &[Vec<u8>], first_time: u64, step: u64) -> Vec<u8> {
        let mut out = Vec::new();
        table(0, &[0, 0, 1, 0xC1, 0, 0, 0, 1, 0xE1, 0x00], &mut out);
        let mut pmt = vec![2, 0, 1, 0xC1, 0, 0, 0xE1, 0x01, 0xF0, 0, 0x1B, 0xE1, 0x01, 0xF0, 0];
        pmt.extend(kind);
        table(0x100, &pmt, &mut out);
        write_packets(&[9; 300], 0x101, &mut 0, 0, &mut out);
        let mut counter = 0;
        for (index, frame) in frames.iter().enumerate() {
            let time = (first_time + index as u64 * step) % (1 << 33);
            let mut pes = vec![0, 0, 1, 0xBD, 0, 0, 0x80, 0x80, 5];
            pes.extend([0x21 | (time >> 29) as u8 & 0x0E, (time >> 22) as u8, 1 | (time >> 14) as u8 & 0xFE, (time >> 7) as u8, 1 | (time << 1) as u8]);
            pes.extend(frame);
            write_packets(&pes, 0x102, &mut counter, 0, &mut out);
        }
        out
    }

    /// Renvoie (type de piste, instants, échantillons gauches décodés).
    fn read_back(ts: &[u8]) -> (Vec<u8>, Vec<f64>, Vec<f32>) {
        let (mut kinds, mut times, mut adts) = (Vec::new(), Vec::new(), Vec::new());
        for packet in ts.chunks(PACKET) {
            assert_eq!((packet.len(), packet[0]), (PACKET, 0x47));
            let pid = u16::from(packet[1] & 0x1F) << 8 | u16::from(packet[2]);
            let offset = if packet[3] & 0x20 != 0 { 5 + usize::from(packet[4]) } else { 4 };
            let payload = &packet[offset..];
            if pid == 0x100 {
                let length = 3 + usize::from(payload[3]);
                let body = &payload[1..1 + length];
                assert_eq!(crc32(body), 0, "somme de contrôle de la table");
                kinds = streams(body).unwrap().iter().map(|s| s.kind).collect();
            } else if pid == 0x102 {
                if packet[1] & 0x40 != 0 {
                    let (time, data) = pes_payload(payload).unwrap();
                    times.push(time.unwrap());
                    adts.extend_from_slice(data);
                } else {
                    adts.extend_from_slice(payload);
                }
            }
        }
        let mut left = Vec::new();
        if kinds.contains(&AAC) {
            let frames = filmcraft_aac::split_adts(&adts).unwrap();
            let mut decoder = filmcraft_aac::Decoder::from_adts(&frames[0].0).unwrap();
            for (_, data) in frames {
                left.extend_from_slice(&decoder.decode(data).unwrap()[0]);
            }
        }
        (kinds, times, left)
    }

    /// Trames Dolby d'un son pur de 1 kHz.
    pub fn tone(codec: &str, count: usize) -> Vec<Vec<u8>> {
        let mut parameters = CodecParameters::audio(CodecId::new(codec));
        parameters.sample_rate = Some(48_000);
        parameters.channels = Some(2);
        parameters.sample_format = Some(SampleFormat::S16);
        parameters.bit_rate = Some(192_000);
        let mut registry = CodecRegistry::new();
        oxideav_ac3::register_codecs(&mut registry);
        let mut encoder = registry.first_encoder(&parameters).unwrap();
        let mut frames = Vec::new();
        for f in 0..count {
            let data = (0..1536)
                .flat_map(|i| {
                    let v = ((f * 1536 + i) as f32 * 1000.0 * std::f32::consts::TAU / 48_000.0).sin() * 0.5 * 32767.0;
                    [(v as i16).to_le_bytes(), (v as i16).to_le_bytes()].concat()
                })
                .collect();
            let audio = oxideav_core::AudioFrame { samples: 1536, pts: None, data: vec![data] };
            encoder.send_frame(&Frame::Audio(audio)).unwrap();
            while let Ok(packet) = encoder.receive_packet() {
                frames.push(packet.data.to_vec());
            }
        }
        frames
    }
    use oxideav_core::{CodecId, CodecParameters, CodecRegistry, Frame, SampleFormat};

    fn check_tone(left: &[f32]) {
        let middle = &left[9600..left.len() - 9600];
        let peak = middle.iter().fold(0f32, |m, v| m.max(v.abs()));
        assert!((0.45..0.55).contains(&peak), "niveau {peak}");
        let crossings = middle.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count() as f32;
        let frequency = crossings * 48_000.0 / middle.len() as f32;
        assert!((995.0..1005.0).contains(&frequency), "fréquence {frequency}");
    }

    #[test]
    fn converts_dolby_and_keeps_time() {
        let ac3 = [0x81, 0xE1, 0x02, 0xF0, 0];
        let dvb = [0x06, 0xE1, 0x02, 0xF0, 3, 0x7A, 1, 0];
        for (codec, kind) in [("ac3", &ac3[..]), ("eac3", &dvb[..])] {
            let input = stream(kind, &tone(codec, 40), 900_000, 2880);
            let mut converter = TsConverter::default();
            let mut out = Vec::new();
            // Morceaux de taille quelconque, comme sur le réseau.
            input.chunks(777).for_each(|c| converter.push(c, &mut out));
            let (kinds, times, left) = read_back(&out);
            assert_eq!(kinds, [0x1B, AAC], "{codec}");
            assert!((times[0] - 10.0).abs() < 0.001, "{codec} début {}", times[0]);
            assert!(times.windows(2).all(|w| (w[1] - w[0] - 1024.0 / 48_000.0).abs() < 0.0001), "{codec}");
            check_tone(&left);
            assert!(out.windows(100).any(|w| w == [9; 100]), "la vidéo est conservée");
        }
    }

    #[test]
    fn follows_video_when_audio_clock_is_absurd() {
        // Image à 1000 s et plus ; le son annonce 5 s et n'avance que de 3 unités par paquet.
        let sound = tone("eac3", 200);
        let mut input = Vec::new();
        table(0, &[0, 0, 1, 0xC1, 0, 0, 0, 1, 0xE1, 0x00], &mut input);
        table(0x100, &[2, 0, 1, 0xC1, 0, 0, 0xE1, 0x01, 0xF0, 0, 0x1B, 0xE1, 0x01, 0xF0, 0, 0x87, 0xE1, 0x02, 0xF0, 0], &mut input);
        let pes = |id: u8, t: u64, data: &[u8]| {
            let mut p = vec![0, 0, 1, id, 0, 0, 0x80, 0x80, 5];
            p.extend([0x21 | (t >> 29) as u8 & 0x0E, (t >> 22) as u8, 1 | (t >> 14) as u8 & 0xFE, (t >> 7) as u8, 1 | (t << 1) as u8]);
            p.extend(data);
            p
        };
        let (mut v, mut a) = (0, 0);
        for (i, frame) in sound.iter().enumerate() {
            write_packets(&pes(0xE0, 90_000_000 + i as u64 * 2880, &[9; 50]), 0x101, &mut v, 0, &mut input);
            write_packets(&pes(0xBD, 450_000 + i as u64 * 3, frame), 0x102, &mut a, 0, &mut input);
        }
        let mut out = Vec::new();
        TsConverter::default().push(&input, &mut out);
        let (_, times, left) = read_back(&out);
        assert!((times[0] - 1000.0).abs() < 0.05, "début {}", times[0]);
        assert!((times.last().unwrap() - 1006.4).abs() < 0.1);
        assert!(times.windows(2).all(|w| (w[1] - w[0] - 1024.0 / 48_000.0).abs() < 0.0001), "son continu");
        check_tone(&left);
    }

    #[test]
    fn survives_damage_and_clock_wrap() {
        let mut input = stream(&[0x81, 0xE1, 0x02, 0xF0, 0], &tone("ac3", 40), (1 << 33) - 20_000, 2880);
        for i in (5000..input.len()).step_by(3001) {
            input[i] ^= 0x5A;
        }
        let mut converter = TsConverter::default();
        let mut out = Vec::new();
        converter.push(&[1, 2, 3], &mut out);
        converter.push(&input, &mut out);
        let (_, times, left) = read_back(&out);
        assert!(times.len() > 10);
        assert!(left.iter().all(|v| v.abs() < 1.2), "aucun claquement");
        assert!(times.last().unwrap() < &2.0, "l'horloge a bien bouclé");
    }

    #[test]
    fn leaves_other_streams_untouched() {
        let input = stream(&[0x0F, 0xE1, 0x02, 0xF0, 0], &[vec![1; 400]], 0, 0);
        let mut out = Vec::new();
        TsConverter::default().push(&input, &mut out);
        assert!(out == input);
    }
}
