// Le processus qui écoute : il charge les modèles, puis répond à { samples, needsText } par { text, print }. Lancé par local.js, jamais seul.
const { SAMPLE_RATE } = require('../helpers/wav');
const { pathOf } = require('./modeles');
const sherpa = require('sherpa-onnx-node');

// Du silence autour : sans lui, le modèle avale le premier son et le dernier mot d'une phrase courte (mesuré : une sur cinq coupée
// avec 1 s à la fin, aucune avec 0,3 s avant et 1,6 s après).
const LEAD = new Float32Array(0.3 * SAMPLE_RATE);
const TAIL = new Float32Array(1.6 * SAMPLE_RATE);
const common = { numThreads: 2, provider: 'cpu', debug: 0 };

const recognizer = new sherpa.OnlineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
        ...common,
        transducer: { encoder: pathOf('encoder'), decoder: pathOf('decoder'), joiner: pathOf('joiner') },
        tokens: pathOf('tokens'),
    },
});
const extractor = new sherpa.SpeakerEmbeddingExtractor({ ...common, model: pathOf('speaker') });

function transcribe(samples) {
    const stream = recognizer.createStream();
    for (const part of [LEAD, samples, TAIL]) stream.acceptWaveform({ samples: part, sampleRate: SAMPLE_RATE });
    stream.inputFinished();
    while (recognizer.isReady(stream)) recognizer.decode(stream);
    // Le point final, mis ou pas selon les fois, ne dit rien.
    return recognizer.getResult(stream).text.trim().replace(/[\s.,]+$/, '');
}

function printOf(samples) {
    const stream = extractor.createStream();
    stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
    stream.inputFinished();
    return Array.from(extractor.compute(stream, false));
}

process.on('message', ({ id, samples, needsText }) => {
    try {
        process.send({ id, text: needsText ? transcribe(samples) : null, print: printOf(samples) });
    } catch (err) {
        process.send({ id, error: err.message });
    }
});
// L'API s'est arrêtée.
process.on('disconnect', () => process.exit(0));
process.send({ isReady: true });
