const fs = require('node:fs');
const path = require('node:path');
const { ENGINE, ENVIRONMENT } = require('./navigateurs');
const { defineConfig } = require('@playwright/test');

const RESULTS = path.join(__dirname, 'resultats');
const SOUND = path.join(RESULTS, 'micro.wav');

// Ce que le faux micro entend, en boucle : une note tenue, assez pour que l'API y reconnaisse du son. Les mots viennent de maison.js.
function writeSound() {
    const rate = 16000;
    const samples = 2 * rate;
    const wav = Buffer.alloc(44 + 2 * samples);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(2 * rate, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(2 * samples, 40);
    for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(9000 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + 2 * i);
    fs.mkdirSync(RESULTS, { recursive: true });
    fs.writeFileSync(SOUND, wav);
}
// Une seule fois : chaque processus d'essai relit ce fichier, et Playwright vide outputDir au départ (un sous-dossier, donc).
if (!process.env.TEST_WORKER_INDEX) writeSound();

// WebKit sous Linux n'a ni micro simulé ni MediaRecorder : essai.js les lui prête.
const LAUNCH = {
    // fake-ui accorde le micro sans rien demander ; sans lui, Chromium sans fenêtre n'en a aucun.
    chromium: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${SOUND}`] },
    // Son propre faux micro : une note tenue, lui aussi.
    firefox: { env: ENVIRONMENT, firefoxUserPrefs: { 'media.navigator.permission.disabled': true, 'media.navigator.streams.fake': true } },
    webkit: { env: ENVIRONMENT },
};

module.exports = defineConfig({
    testDir: 'essais',
    outputDir: path.join(RESULTS, 'echecs'),
    reporter: 'list',
    fullyParallel: true,
    // Chaque essai a sa maison (une API, une base) et son navigateur.
    workers: 4,
    timeout: 60_000,
    // La carte simulée obéit en une seconde environ.
    expect: { timeout: 10_000 },
    use: {
        browserName: ENGINE,
        locale: 'fr-FR',
        screenshot: 'only-on-failure',
        trace: 'retain-on-failure',
        launchOptions: LAUNCH[ENGINE],
    },
    projects: [
        // Playwright ne sait pas imiter un téléphone dans Firefox : la largeur et le doigt seulement.
        { name: 'téléphone', use: { viewport: { width: 390, height: 844 }, hasTouch: true, ...(ENGINE !== 'firefox' && { isMobile: true }) } },
        { name: 'ordinateur', use: { viewport: { width: 1280, height: 800 } } },
    ],
});
