// Ce que chaque essai reçoit : `maison`, neuve et à lui seul, et `page`, surveillée.
const { fork } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test: base, expect } = require('@playwright/test');
const note = require('./son');
const { collect } = require('../outils/traces');

const START_MS = 40_000;
// Le temps de parler. L'API refuse moins de 0,3 seconde de son pour un ordre et de 0,8 pour une phrase à apprendre ; le micro en rend
// toujours au moins autant que l'attente.
const ORDER_MS = 500;
const LESSON_MS = 1000;

// Ce que cet essai a exécuté de l'API et les pages qu'il a ouvertes : outils/tester.js en déduit quand le relancer. Rien sans lui.
function trace(file, content) {
    const folder = path.join(process.env.MAISON_TRACES, path.basename(file));
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `${crypto.randomUUID()}.json`), JSON.stringify(content));
}

class Maison {
    #child;
    #reports;
    #log = '';

    async start() {
        if (process.env.MAISON_TRACES) this.#reports = fs.mkdtempSync(path.join(process.env.MAISON_TRACES, 'maison-'));
        const env = { ...process.env, ...(this.#reports && { NODE_V8_COVERAGE: this.#reports }) };
        this.#child = fork(path.join(__dirname, 'maison.js'), { silent: true, env });
        for (const stream of [this.#child.stdout, this.#child.stderr]) stream.on('data', (part) => { this.#log += part; });
        ({ url: this.url } = await this.#next());
        this.token = await this.#login('admin@exemple.test');
    }

    async stop() {
        if (this.#child.exitCode !== null || this.#child.signalCode !== null) return;
        const stopped = new Promise((resolve) => this.#child.once('exit', resolve));
        this.#child.kill();
        await stopped;
    }

    // Une fois arrêtée : { 'API/src/app.js': débuts des fonctions appelées }.
    called() {
        const seen = collect(this.#reports, {});
        fs.rmSync(this.#reports, { recursive: true });
        return Object.fromEntries(Object.entries(seen).map(([file, starts]) => [file, [...starts]]));
    }

    // Ce que dira la prochaine phrase au micro, et qui la dit : « admin » ou « inconnu ».
    hears(text, voice = 'admin') {
        return this.#tell({ heard: { text, voice } });
    }

    // Apprend la voix de ce compte par la route de la page « Ma voix » : cinq phrases, sans attendre le micro.
    async learns(email) {
        const token = await this.#login(email);
        for (let learned = 1; learned <= 5; learned++) {
            const res = await fetch(`${this.url}/api/v1/voix/phrases`, {
                method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'audio/wav' }, body: note(1),
            });
            expect(res.status, `phrase ${learned}`).toBe(201);
            expect((await res.json()).learned).toBe(learned);
        }
    }

    // Quelqu'un entre dans la pièce de ce capteur (« salon »), ou en sort.
    walks(sensor) {
        return this.#tell({ walk: sensor });
    }

    // Il y fait chaud, ou humide : { temperature: 29 }.
    feels(sensor, measures) {
        return this.#tell({ feel: { sensor, measures } });
    }

    // La carte de la démo perd son alimentation (false), ou la retrouve (true).
    plugs(isPlugged) {
        return this.#tell({ plugged: isPlugged });
    }

    // Le robot se bloque (« brosse coincée »), ou est dégagé (null).
    blocks(problem) {
        return this.#tell({ stuck: problem });
    }

    // La serrure ne répond plus (true), ou répond à nouveau (false).
    mutes(isMute) {
        return this.#tell({ mute: isMute });
    }

    // L'état tel que l'API le donne, sans passer par la page.
    async read(route) {
        const res = await fetch(`${this.url}/api/v1/${route}`, { headers: { Authorization: `Bearer ${this.token}` } });
        expect(res.status, `GET ${route}`).toBe(200);
        return res.json();
    }

    // { plafond: true, … } : l'état réel, annoncé par la carte.
    async lamps() {
        return Object.fromEntries((await this.read('lumos')).lumos.map(({ id, isActive }) => [id, isActive]));
    }

    async #login(email) {
        const res = await fetch(`${this.url}/api/v1/user/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password: 'demo' }),
        });
        expect(res.status, `connexion de ${email}`).toBe(200);
        return (await res.json()).token;
    }

    async #tell(message) {
        const ready = this.#next();
        this.#child.send(message);
        await ready;
    }

    #next() {
        return new Promise((resolve, reject) => {
            const child = this.#child;
            const end = (settle, value) => {
                clearTimeout(timer);
                child.off('message', onMessage);
                child.off('exit', onExit);
                settle(value);
            };
            const onMessage = (message) => end(resolve, message);
            const onExit = () => end(reject, new Error(`La maison d'essai s'est arrêtée :\n${this.#log}`));
            const timer = setTimeout(() => end(reject, new Error(`La maison d'essai ne répond pas :\n${this.#log}`)), START_MS);
            child.on('message', onMessage);
            child.on('exit', onExit);
        });
    }
}

// La page tient dans la largeur : aucun défilement de côté. Sur téléphone, le navigateur élargit la page au lieu de déborder.
async function expectToFit(page) {
    const { width } = page.viewportSize();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), `${page.url()} déborde de ${width} px`)
        .toBeLessThanOrEqual(width);
}

// Le navigateur des essais n'a aucune voix : celle-ci note ce qu'elle dirait, et si un micro était ouvert à ce moment.
function lendVoice() {
    const said = [];
    let micros = 0;
    const { getUserMedia } = MediaDevices.prototype;
    MediaDevices.prototype.getUserMedia = async function (...args) {
        const stream = await getUserMedia.apply(this, args);
        micros++;
        for (const track of stream.getTracks()) {
            const stop = track.stop.bind(track);
            track.stop = () => {
                micros--;
                stop();
            };
        }
        return stream;
    };
    const voice = { name: 'Essai', lang: 'fr-FR', localService: true, default: true };
    window.SpeechSynthesisUtterance = class {
        constructor(text) { this.text = text; }
    };
    Object.defineProperty(window, 'speechSynthesis', {
        value: {
            getVoices: () => [voice],
            addEventListener() { },
            speak({ text }) { if (text) said.push(micros > 0 ? `MICRO OUVERT : ${text}` : text); },
            cancel() { },
        },
    });
    window.essaiDit = said;
}

// WebKit sous Linux n'a pas de MediaRecorder (Safari, si) et refuse le micro : celui-ci donne une note tenue, du temps de l'enregistrement.
// Tout le reste est vrai : la page décode ce son, le ramène à 16 kHz et l'envoie.
function lendMicrophone() {
    const RATE = 48_000;
    const note = (seconds) => {
        const samples = Int16Array.from({ length: Math.round(seconds * RATE) }, (_, i) => 9000 * Math.sin(2 * Math.PI * 440 * i / RATE));
        const head = new DataView(new ArrayBuffer(44));
        [...'RIFF'].forEach((c, i) => head.setUint8(i, c.charCodeAt(0)));
        head.setUint32(4, 36 + samples.byteLength, true);
        [...'WAVEfmt '].forEach((c, i) => head.setUint8(8 + i, c.charCodeAt(0)));
        head.setUint32(16, 16, true);
        head.setUint16(20, 1, true);
        head.setUint16(22, 1, true);
        head.setUint32(24, RATE, true);
        head.setUint32(28, 2 * RATE, true);
        head.setUint16(32, 2, true);
        head.setUint16(34, 16, true);
        [...'data'].forEach((c, i) => head.setUint8(36 + i, c.charCodeAt(0)));
        head.setUint32(40, samples.byteLength, true);
        return new Blob([head.buffer, samples.buffer], { type: 'audio/wav' });
    };
    // Sur le prototype : WebKit peut oublier ce qu'on ajoute à navigator.mediaDevices.
    MediaDevices.prototype.getUserMedia = async () => {
        // Les mêmes à chaque lecture, comme un vrai micro.
        const tracks = [{ stop() {} }];
        return { getTracks: () => tracks };
    };
    window.MediaRecorder = class extends EventTarget {
        state = 'inactive';
        #startedAt = 0;
        start() {
            this.state = 'recording';
            this.#startedAt = performance.now();
        }
        stop() {
            this.state = 'inactive';
            const data = note((performance.now() - this.#startedAt) / 1000);
            setTimeout(() => {
                this.dispatchEvent(Object.assign(new Event('dataavailable'), { data }));
                this.dispatchEvent(new Event('stop'));
            });
        }
    };
}

const test = base.extend({
    context: async ({ browser, context, browserName }, use, { file }) => {
        if (browserName === 'webkit') await context.addInitScript(lendMicrophone);
        const visited = new Set();
        const watch = (one) => one.on('page', (page) => page.on('framenavigated', (frame) => {
            if (frame.url().startsWith('http')) visited.add(new URL(frame.url()).pathname);
        }));
        watch(context);
        // Un second navigateur, ouvert par l'essai lui-même (un autre compte), compte aussi.
        const { newContext } = browser;
        browser.newContext = async (...args) => watch(await newContext.apply(browser, args));
        await use(context);
        browser.newContext = newContext;
        if (process.env.MAISON_TRACES) trace(file, { visited: [...visited] });
    },
    maison: async ({}, use, { file }) => {
        const maison = new Maison();
        try {
            await maison.start();
            await use(maison);
        } finally {
            await maison.stop();
            if (process.env.MAISON_TRACES) trace(file, { seen: maison.called() });
        }
    },
    baseURL: async ({ maison }, use) => use(maison.url),
    page: async ({ page }, use) => {
        const errors = [];
        page.on('pageerror', (err) => errors.push(err.message));
        page.on('console', (message) => {
            // Un refus de l'API (4xx) s'y écrit aussi : ce n'est pas une erreur de la page.
            if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text());
        });
        await use(page);
        expect(errors, 'erreurs JavaScript dans la page').toEqual([]);
        await expectToFit(page);
    },
});

// Comme une personne : l'écran de connexion, puis la page Infos, et de là Lumos.
async function login(page, email) {
    await page.goto('/');
    await page.getByLabel('Adresse e-mail').fill(email);
    await page.getByLabel('Mot de passe', { exact: true }).fill('demo');
    await expectToFit(page);
    await page.getByRole('button', { name: 'Connexion' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Infos serveur' })).toBeVisible();
    await open(page, 'Lumos');
}

// Par le menu, en bas sur téléphone et en haut sur ordinateur.
async function open(page, name) {
    await page.getByRole('banner').getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expectToFit(page);
}

// Une lampe de la page Lumos.
const lamp = (page, name) => page.getByRole('switch', { name });

// Toucher, parler, toucher.
async function speak(page, label, ms = ORDER_MS) {
    await page.getByRole('button', { name: label }).click();
    const stop = page.getByRole('button', { name: "J'ai fini" });
    await expect(stop).toBeVisible();
    await page.waitForTimeout(ms);
    await stop.click();
}

// Depuis Lumos, les cinq phrases lues au micro ; finit sur la page de la voix. Dix secondes : pour les essais qui portent sur l'apprentissage.
async function learnVoice(page) {
    await page.getByRole('link', { name: 'Apprendre ma voix' }).click();
    for (let i = 1; i <= 5; i++) {
        await expect(page.getByRole('heading', { name: `Phrase ${i} sur 5` })).toBeVisible();
        await speak(page, 'Lire la phrase', LESSON_MS);
    }
    await expect(page.getByRole('heading', { name: 'Votre voix est apprise' })).toBeVisible();
}

// Depuis Lumos, comme si le compte connecté avait déjà appris sa voix : une seconde au lieu de dix. Finit au même endroit que learnVoice.
async function knowVoice(page, maison, email = 'admin@exemple.test') {
    await maison.learns(email);
    await page.getByRole('link', { name: 'Apprendre ma voix' }).click();
    await expect(page.getByRole('heading', { name: 'Votre voix est apprise' })).toBeVisible();
}

module.exports = { test, expect, expectToFit, knowVoice, learnVoice, lendVoice, login, open, lamp, speak };
