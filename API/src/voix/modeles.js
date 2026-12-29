// Les modèles libres de la commande vocale, téléchargés par `npm run voix:installer` et jamais dans le dépôt.
//   parole : Kroko ASR français (Banafo, CC BY-SA), converti pour sherpa-onnx ;
//   voix : 3D-Speaker CAM++ (Alibaba, Apache 2.0), qui résume une voix en 192 nombres.
const fs = require('node:fs');
const path = require('node:path');
const config = require('../../config');

const KROKO = 'https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-fr-kroko-2025-08-06/resolve/08b84b7b7cf519be9817e9c16919d96a7a8bad91';
const SPEAKER = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models';

const FILES = {
    encoder: { name: 'kroko-fr-encoder.onnx', url: `${KROKO}/encoder.onnx`, sha256: 'e02facae1daf6f1f13da67ea3ace7c722516d0868d1768d78c0580bc22cc0c5b' },
    decoder: { name: 'kroko-fr-decoder.onnx', url: `${KROKO}/decoder.onnx`, sha256: '6aed547570e3ab5afc05429a017cedd3a056c16df3baa5703f02461cefa25bac' },
    joiner: { name: 'kroko-fr-joiner.onnx', url: `${KROKO}/joiner.onnx`, sha256: 'a51eec759bcdcaae2614686fa2a8b57417b2d420dd55a5a5558b388d35a9b2b6' },
    tokens: { name: 'kroko-fr-tokens.txt', url: `${KROKO}/tokens.txt`, sha256: 'fedfb9c844bfb2bf14171f8184863e3d617b815a8667bdd9fc9a3149fde73298' },
    speaker: {
        name: 'campplus-zh-en.onnx',
        url: `${SPEAKER}/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx`,
        sha256: '53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b',
    },
};

const pathOf = (key) => path.join(config.VOIX_MODELES, FILES[key].name);

exports.FILES = FILES;
exports.pathOf = pathOf;
exports.isInstalled = () => Object.keys(FILES).every((key) => fs.existsSync(pathOf(key)));
// Deux modèles différents ne donnent pas des empreintes comparables : changer de modèle, c'est réapprendre les voix.
exports.SPEAKER_MODEL = 'campplus-zh-en';
