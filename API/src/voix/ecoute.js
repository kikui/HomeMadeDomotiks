// Le processus qui écoute : il charge les modèles, puis répond à { samples, needsText, isSecond } par { text, print }. Lancé par local.js, jamais seul.
const { SAMPLE_RATE } = require('../helpers/wav');
const { pathOf } = require('./modeles');
const sherpa = require('sherpa-onnx-node');

// Du silence autour : sans lui, le modèle avale le premier son et le dernier mot d'une phrase courte (mesuré : une sur cinq coupée
// avec 1 s à la fin, aucune avec 0,3 s avant et 1,6 s après).
const LEAD = new Float32Array(0.3 * SAMPLE_RATE);
// Un autre silence décale le découpage du son, et le modèle entend parfois autre chose : un tiers des phrases ratées est récupéré.
const SECOND_LEAD = new Float32Array(0.1 * SAMPLE_RATE);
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

function transcribe(samples, isSecond) {
    const stream = recognizer.createStream();
    for (const part of [isSecond ? SECOND_LEAD : LEAD, samples, TAIL]) stream.acceptWaveform({ samples: part, sampleRate: SAMPLE_RATE });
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

process.on('message', ({ id, samples, needsText, isSecond }) => {
    try {
        process.send({ id, text: needsText ? transcribe(samples, isSecond) : null, print: isSecond ? null : printOf(samples) });
    } catch (err) {
        process.send({ id, error: err.message });
    }
    // Node ne voit pas la mémoire que sherpa garde pour chaque phrase : sans cela, 2 Go après quelques centaines d'ordres.
    global.gc?.();
});
// L'API s'est arrêtée.
process.on('disconnect', () => process.exit(0));
process.send({ isReady: true });
