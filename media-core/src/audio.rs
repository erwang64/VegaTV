//! Dolby (AC-3 / E-AC-3) vers AAC stéréo.

use filmcraft_aac::{Encoder, EncoderConfig};
use filmcraft_ac3::{Header, parse_header};
use oxideav_core::{CodecId, CodecParameters, CodecRegistry, Decoder, Frame, Packet, SampleFormat, TimeBase};

const BITRATE: u32 = 192_000;
pub const AAC_FRAME: i64 = 1024;
/// Au-delà, la trame est considérée comme abîmée : mieux vaut un silence qu'un claquement.
const MAX_PEAK: f32 = 4.0;
const MINUS_3DB: f32 = std::f32::consts::FRAC_1_SQRT_2;

/// Une trame AAC ; `time` est exprimé en échantillons.
pub struct AacFrame {
    pub time: i64,
    pub sample_rate: u32,
    pub data: Vec<u8>,
}

pub struct Converter {
    adts: bool,
    buffer: Vec<u8>,
    /// Horodatages reçus (secondes) et leur position dans `buffer`.
    marks: Vec<(usize, f64)>,
    ac3: filmcraft_ac3::Decoder,
    eac3: Option<Box<dyn Decoder>>,
    encoder: Option<Encode>,
}

struct Encode {
    encoder: Encoder,
    sample_rate: u32,
    /// Instant du premier échantillon, en échantillons.
    start: i64,
    received: i64,
    produced: i64,
}

impl Converter {
    /// `adts` : ajoute à chaque trame l'en-tête nécessaire dans un flux TS.
    pub fn new(adts: bool) -> Self {
        Self { adts, buffer: Vec::new(), marks: Vec::new(), ac3: filmcraft_ac3::Decoder::new(), eac3: None, encoder: None }
    }

    pub fn push(&mut self, data: &[u8], time: Option<f64>, out: &mut Vec<AacFrame>) {
        if let Some(time) = time {
            self.marks.push((self.buffer.len(), time));
        }
        self.buffer.extend_from_slice(data);
        let mut at = 0;
        while let Some(rest) = self.buffer.get(at..).filter(|r| r.len() >= 8) {
            let Ok(header) = parse_header(rest) else {
                at += 1;
                continue;
            };
            if header.frame_bytes < 8 {
                at += 1;
                continue;
            }
            if rest.len() < header.frame_bytes {
                break;
            }
            // Deux octets de synchronisation peuvent apparaître par hasard : la trame suivante confirme.
            if rest.len() >= header.frame_bytes + 2 && rest[header.frame_bytes..header.frame_bytes + 2] != [0x0B, 0x77] {
                at += 1;
                continue;
            }
            let frame = rest[..header.frame_bytes].to_vec();
            // L'horodatage s'applique à la première trame qui commence après lui.
            let passed = self.marks.iter().take_while(|(position, _)| *position <= at).count();
            let time = self.marks.drain(..passed).last().map(|(_, time)| time);
            at += header.frame_bytes;
            // Les sous-flux dépendants (7.1) complètent un 5.1 déjà complet.
            if header.is_primary() {
                self.frame(&frame, &header, time, out);
            }
        }
        self.buffer.drain(..at);
        for mark in &mut self.marks {
            mark.0 = mark.0.saturating_sub(at);
        }
    }

    fn frame(&mut self, frame: &[u8], header: &Header, time: Option<f64>, out: &mut Vec<AacFrame>) {
        let samples = header.samples();
        let channels = if header.is_eac3() { self.decode_eac3(frame) } else { self.ac3.decode(frame).ok().map(|d| d.channels) };
        let stereo = channels
            .filter(|c| c.len() == header.channels() && c.iter().all(|c| c.len() == samples))
            .map(|c| downmix(&c, header))
            .filter(|s| s.iter().flatten().all(|v| v.abs() <= MAX_PEAK))
            .unwrap_or_else(|| [vec![0.0; samples], vec![0.0; samples]])
            .map(|side| side.into_iter().map(limit).collect::<Vec<f32>>());

        let rate = header.sample_rate;
        let time = time.map(|t| (t * f64::from(rate)).round() as i64);
        if let Some(encode) = &self.encoder {
            // Trou, saut ou changement de format : on repart d'un horodatage juste.
            let drift = time.map_or(0, |t| (t - (encode.start + encode.received)).abs());
            if encode.sample_rate != rate || drift > i64::from(rate) / 20 {
                self.finish(out);
            }
        }
        if self.encoder.is_none() {
            let mut config = EncoderConfig::cbr(rate, 2, BITRATE);
            config.adts = self.adts;
            let Ok(encoder) = Encoder::new(config) else { return };
            self.encoder = Some(Encode { encoder, sample_rate: rate, start: time.unwrap_or(0), received: 0, produced: 0 });
        }
        if let Some(encode) = &mut self.encoder {
            encode.received += samples as i64;
            let frames = encode.encoder.encode(&[&stereo[0], &stereo[1]]);
            encode.emit(frames, out);
        }
    }

    /// Instant (secondes) attendu pour la prochaine trame.
    pub fn expected(&self) -> Option<f64> {
        self.encoder.as_ref().map(|e| (e.start + e.received) as f64 / f64::from(e.sample_rate))
    }

    /// Termine la séquence en cours.
    pub fn finish(&mut self, out: &mut Vec<AacFrame>) {
        if let Some(mut encode) = self.encoder.take() {
            let frames = encode.encoder.flush();
            encode.emit(frames, out);
        }
    }

    fn decode_eac3(&mut self, frame: &[u8]) -> Option<Vec<Vec<f32>>> {
        if self.eac3.is_none() {
            let mut parameters = CodecParameters::audio(CodecId::new("eac3"));
            parameters.sample_format = Some(SampleFormat::F32);
            let mut registry = CodecRegistry::new();
            oxideav_ac3::register_codecs(&mut registry);
            self.eac3 = registry.first_decoder(&parameters).ok();
        }
        let decoder = self.eac3.as_mut()?;
        decoder.send_packet(&Packet::new(0, TimeBase::new(1, 48_000), frame.to_vec())).ok()?;
        let mut channels: Vec<Vec<f32>> = Vec::new();
        while let Ok(Frame::Audio(audio)) = decoder.receive_frame() {
            let samples = audio.samples as usize;
            let data = audio.data.first()?;
            let count = (data.len() / 4).checked_div(samples)?;
            channels.resize(count, Vec::new());
            for (index, value) in data.chunks_exact(4).enumerate() {
                channels[index % count].push(f32::from_le_bytes([value[0], value[1], value[2], value[3]]));
            }
        }
        Some(channels)
    }
}

impl Encode {
    fn emit(&mut self, frames: Vec<Vec<u8>>, out: &mut Vec<AacFrame>) {
        for data in frames {
            // L'encodeur commence par une trame d'amorçage, antérieure au premier échantillon.
            let time = self.start + (self.produced - 1) * AAC_FRAME;
            self.produced += 1;
            if self.produced > 1 {
                out.push(AacFrame { time, sample_rate: self.sample_rate, data });
            }
        }
    }
}

/// Canaux dans l'ordre WAV (L R C LFE Ls Rs) vers stéréo, sans le caisson de basses.
fn downmix(channels: &[Vec<f32>], header: &Header) -> [Vec<f32>; 2] {
    let mode = header.acmod & 7;
    if mode == 1 {
        return [channels[0].clone(), channels[0].clone()];
    }
    if mode == 0 || mode == 2 {
        return [channels[0].clone(), channels[1].clone()];
    }
    let centre = (mode & 1 == 1).then(|| &channels[2]);
    let surround = &channels[2 + usize::from(mode & 1 == 1) + usize::from(header.lfeon)..];
    // Un peu plus fort que la somme théorique des canaux ; `limit` absorbe les rares dépassements.
    let gain = 0.65;
    let mix = |front: &[f32], side: Option<&Vec<f32>>| {
        (0..front.len())
            .map(|i| {
                let centre = centre.map_or(0.0, |c| c[i]);
                let side = side.map_or(0.0, |s| s[i]);
                gain * (front[i] + MINUS_3DB * (centre + side))
            })
            .collect()
    };
    [mix(&channels[0], surround.first()), mix(&channels[1], surround.last())]
}

/// Limiteur doux : transparent jusqu'à 0,8 puis arrondi vers 1.
fn limit(value: f32) -> f32 {
    let level = value.abs();
    if level <= 0.8 { value } else { value.signum() * (0.8 + 0.2 * ((level - 0.8) / 0.2).tanh()) }
}
