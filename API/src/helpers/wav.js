// Lit un enregistrement WAV (16 bits, mono, 16 kHz) et rend ses échantillons entre -1 et 1. Il vient du réseau : tout est vérifié.
const fail = require('./fail');

const SAMPLE_RATE = 16000;
const MAX_SECONDS = 10;
const FRAME = SAMPLE_RATE / 50;

exports.SAMPLE_RATE = SAMPLE_RATE;

exports.readWav = function (buffer) {
    const expected = 'Enregistrement attendu : WAV, 16 bits, mono, 16 kHz (Content-Type: audio/wav)';
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) fail(400, expected);
    if (buffer.toString('latin1', 0, 4) !== 'RIFF' || buffer.toString('latin1', 8, 12) !== 'WAVE') fail(400, expected);
    let isFormatRead = false;
    for (let at = 12; at + 8 <= buffer.length;) {
        const name = buffer.toString('latin1', at, at + 4);
        const start = at + 8;
        // Une taille plus grande que le fichier : un enregistreur coupé net. Prendre ce qui est là.
        const end = Math.min(start + buffer.readUInt32LE(at + 4), buffer.length);
        if (name === 'fmt ') {
            if (end - start < 16) fail(400, expected);
            const [format, channels, rate, bits] = [
                buffer.readUInt16LE(start), buffer.readUInt16LE(start + 2), buffer.readUInt32LE(start + 4), buffer.readUInt16LE(start + 14),
            ];
            if (format !== 1 || channels !== 1 || rate !== SAMPLE_RATE || bits !== 16) fail(400, expected);
            isFormatRead = true;
        } else if (name === 'data') {
            if (!isFormatRead) fail(400, expected);
            const samples = new Float32Array((end - start) >> 1);
            if (samples.length > MAX_SECONDS * SAMPLE_RATE) fail(413, `Enregistrement trop long : ${MAX_SECONDS} secondes au plus`);
            for (let i = 0; i < samples.length; i++) samples[i] = buffer.readInt16LE(start + 2 * i) / 32768;
            return samples;
        }
        // Un bloc de taille impaire est suivi d'un octet de remplissage.
        at = end + ((end - start) & 1);
    }
    return fail(400, expected);
};

// Secondes où il y a du son : ni le silence, ni le souffle du micro.
exports.soundSeconds = function (samples) {
    const levels = [];
    for (let at = 0; at + FRAME <= samples.length; at += FRAME) {
        let sum = 0;
        for (let i = at; i < at + FRAME; i++) sum += samples[i] ** 2;
        levels.push(Math.sqrt(sum / FRAME));
    }
    const threshold = Math.max(0.004, 0.1 * levels.reduce((a, b) => Math.max(a, b), 0));
    return levels.filter((level) => level > threshold).length * FRAME / SAMPLE_RATE;
};
