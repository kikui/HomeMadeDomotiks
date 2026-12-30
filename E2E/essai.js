// Ce que chaque essai reçoit : `maison`, neuve et à lui seul, et `page`, surveillée.
const { fork } = require('node:child_process');
const path = require('node:path');
const { test: base, expect } = require('@playwright/test');

const START_MS = 40_000;

class Maison {
    #child;
    #log = '';

    async start() {
        this.#child = fork(path.join(__dirname, 'maison.js'), { silent: true });
        for (const stream of [this.#child.stdout, this.#child.stderr]) stream.on('data', (part) => { this.#log += part; });
        ({ url: this.url } = await this.#next());
        const res = await fetch(`${this.url}/api/v1/user/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'admin@exemple.test', password: 'demo' }),
        });
        this.token = (await res.json()).token;
    }

    async stop() {
        if (this.#child.exitCode !== null || this.#child.signalCode !== null) return;
        const stopped = new Promise((resolve) => this.#child.once('exit', resolve));
        this.#child.kill();
        await stopped;
    }

    // Ce que dira la prochaine phrase au micro, et qui la dit : « admin » ou « inconnu ».
    hears(text, voice = 'admin') {
        return this.#tell({ heard: { text, voice } });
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

const test = base.extend({
    maison: async ({}, use) => {
        const maison = new Maison();
        try {
            await maison.start();
            await use(maison);
        } finally {
            await maison.stop();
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
async function speak(page, label) {
    await page.getByRole('button', { name: label }).click();
    const stop = page.getByRole('button', { name: "J'ai fini" });
    await expect(stop).toBeVisible();
    // Le temps de la phrase : l'API refuse moins de 0,8 seconde de son.
    await page.waitForTimeout(1500);
    await stop.click();
}

// Depuis Lumos, les cinq phrases ; finit sur la page de la voix.
async function learnVoice(page) {
    await page.getByRole('link', { name: 'Apprendre ma voix' }).click();
    for (let i = 1; i <= 5; i++) {
        await expect(page.getByRole('heading', { name: `Phrase ${i} sur 5` })).toBeVisible();
        await speak(page, 'Lire la phrase');
    }
    await expect(page.getByRole('heading', { name: 'Votre voix est apprise' })).toBeVisible();
}

module.exports = { test, expect, expectToFit, learnVoice, login, open, lamp, speak };
