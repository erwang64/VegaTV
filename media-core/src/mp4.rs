//! Écriture de MP4 fragmenté, le format accepté par tous les navigateurs (une piste par flux).

pub struct Sample {
    pub decode: i64,
    pub present: i64,
    pub duration: u32,
    pub key: bool,
    pub data: Vec<u8>,
}

pub struct Video<'a> {
    pub hevc: bool,
    pub config: &'a [u8],
    pub width: u16,
    pub height: u16,
}

fn atom(name: &[u8; 4], parts: &[&[u8]]) -> Vec<u8> {
    let size = 8 + parts.iter().map(|p| p.len()).sum::<usize>();
    let mut out = Vec::with_capacity(size);
    out.extend((size as u32).to_be_bytes());
    out.extend(name);
    parts.iter().for_each(|p| out.extend_from_slice(p));
    out
}

fn words(values: &[u32]) -> Vec<u8> {
    values.iter().flat_map(|v| v.to_be_bytes()).collect()
}

const MATRIX: [u32; 9] = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x4000_0000];

fn header(timescale: u32, size: (u16, u16), handler: &[u8; 4], media: &[u8], entry: &[u8]) -> Vec<u8> {
    let volume: u32 = if handler == b"soun" { 0x0100_0000 } else { 0 };
    let mvhd = [words(&[0, 0, 0, 1000, 0, 0x10000, 0x0100_0000, 0, 0]), words(&MATRIX), words(&[0, 0, 0, 0, 0, 0, 2])].concat();
    let tkhd = [
        words(&[3, 0, 0, 1, 0, 0, 0, 0, 0, volume]),
        words(&MATRIX),
        words(&[u32::from(size.0) << 16, u32::from(size.1) << 16]),
    ]
    .concat();
    let mdhd = words(&[0, 0, 0, timescale, 0, 0x55C4_0000]);
    let hdlr = [&words(&[0, 0])[..], handler, &[0; 12], b"VegaTV\0"].concat();
    let dinf = atom(b"dinf", &[&atom(b"dref", &[&words(&[0, 1]), &atom(b"url ", &[&words(&[1])])])]);
    let stbl = atom(
        b"stbl",
        &[
            &atom(b"stsd", &[&words(&[0, 1]), entry]),
            &atom(b"stts", &[&words(&[0, 0])]),
            &atom(b"stsc", &[&words(&[0, 0])]),
            &atom(b"stsz", &[&words(&[0, 0, 0])]),
            &atom(b"stco", &[&words(&[0, 0])]),
        ],
    );
    let mdia = atom(b"mdia", &[&atom(b"mdhd", &[&mdhd]), &atom(b"hdlr", &[&hdlr]), &atom(b"minf", &[media, &dinf, &stbl])]);
    let trak = atom(b"trak", &[&atom(b"tkhd", &[&tkhd]), &mdia]);
    let mvex = atom(b"mvex", &[&atom(b"trex", &[&words(&[0, 1, 1, 0, 0, 0])])]);
    [
        atom(b"ftyp", &[b"iso5", &words(&[1]), b"iso5iso6mp41"]),
        atom(b"moov", &[&atom(b"mvhd", &[&mvhd]), &trak, &mvex]),
    ]
    .concat()
}

pub fn video_header(video: &Video, timescale: u32) -> Vec<u8> {
    let [w0, w1] = video.width.to_be_bytes();
    let [h0, h1] = video.height.to_be_bytes();
    let fixed = [
        &[0, 0, 0, 0, 0, 0, 0, 1][..],
        &[0; 16],
        &[w0, w1, h0, h1],
        &words(&[0x48_0000, 0x48_0000, 0]),
        &[0, 1],
        &[0; 32],
        &[0, 0x18, 0xFF, 0xFF],
    ]
    .concat();
    let (entry, config): (&[u8; 4], &[u8; 4]) = if video.hevc { (b"hvc1", b"hvcC") } else { (b"avc1", b"avcC") };
    let entry = atom(entry, &[&fixed, &atom(config, &[video.config])]);
    header(timescale, (video.width, video.height), b"vide", &atom(b"vmhd", &[&words(&[1, 0, 0])]), &entry)
}

pub fn audio_header(sample_rate: u32) -> Vec<u8> {
    const RATES: [u32; 13] = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
    let index = RATES.iter().position(|r| *r == sample_rate).unwrap_or(3) as u16;
    let config = (2u16 << 11 | index << 7 | 2 << 3).to_be_bytes(); // AAC-LC, stéréo
    let decoder = [&[0x04, 17, 0x40, 0x15, 0, 0, 0][..], &words(&[256_000, 192_000]), &[0x05, 2], &config].concat();
    let descriptor = [&[0x03, 3 + decoder.len() as u8 + 3, 0, 1, 0][..], &decoder, &[0x06, 1, 2]].concat();
    let fixed = [&[0, 0, 0, 0, 0, 0, 0, 1][..], &[0; 8], &[0, 2, 0, 16, 0, 0, 0, 0], &words(&[sample_rate << 16])].concat();
    let entry = atom(b"mp4a", &[&fixed, &atom(b"esds", &[&words(&[0]), &descriptor])]);
    header(sample_rate, (0, 0), b"soun", &atom(b"smhd", &[&words(&[0, 0])]), &entry)
}

pub fn fragment(sequence: &mut u32, samples: &[Sample], out: &mut Vec<u8>) {
    let Some(first) = samples.first() else { return };
    *sequence += 1;
    let build = |offset: u32| {
        // durée, taille, drapeaux et décalage de présentation (signé) pour chaque image
        let mut trun = words(&[0x0100_0F01, samples.len() as u32, offset]);
        for s in samples {
            let flags = if s.key { 0x0200_0000 } else { 0x0101_0000 };
            trun.extend(words(&[s.duration, s.data.len() as u32, flags, (s.present - s.decode) as i32 as u32]));
        }
        let tfdt = [&words(&[0x0100_0000])[..], &first.decode.to_be_bytes()].concat();
        let traf = atom(b"traf", &[&atom(b"tfhd", &[&words(&[0x0002_0000, 1])]), &atom(b"tfdt", &[&tfdt]), &atom(b"trun", &[&trun])]);
        atom(b"moof", &[&atom(b"mfhd", &[&words(&[0, *sequence])]), &traf])
    };
    let size = build(0).len() as u32;
    out.extend(build(size + 8));
    let total = 8 + samples.iter().map(|s| s.data.len()).sum::<usize>();
    out.extend((total as u32).to_be_bytes());
    out.extend(b"mdat");
    samples.iter().for_each(|s| out.extend_from_slice(&s.data));
}
