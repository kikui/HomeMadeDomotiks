// L'oreille de la maison : tout se passe sur ce serveur, aucun son ne part ailleurs. Les modèles tournent dans leur propre
// processus : l'API répond pendant qu'ils calculent, survit à leur panne et rend leur mémoire (300 Mo environ) quand ils ne servent plus.
const { fork } = require('node:child_process');
const path = require('node:path');
const { isInstalled } = require('./modeles');

const IDLE_MS = 10 * 60_000;
// Chargement compris, au premier ordre.
const TIMEOUT_MS = 40_000;
const MAX_WAITING = 4;

class LocalEar {
    #child = null;
    #idle;
    #nextId = 1;
    // id → { resolve, reject, timer }
    #waiting = new Map();

    isInstalled() {
        return isInstalled();
    }

    // Charge les modèles d'avance : quelques secondes de gagnées sur le premier ordre.
    wake() {
        if (this.isInstalled()) this.#start();
    }

    // samples : 16 kHz, entre -1 et 1. Rend { text, print } : ce qui est dit (null sans needsText), et l'empreinte de la voix
    // (null avec isSecond, qui réécoute le même son autrement).
    listen(samples, { needsText = true, isSecond = false } = {}) {
        if (this.#waiting.size >= MAX_WAITING) {
            return Promise.reject(Object.assign(new Error('Trop d’ordres à la fois, réessayez'), { status: 429 }));
        }
        const child = this.#start();
        const id = this.#nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => this.#stop(child, new Error('Commande vocale : pas de réponse des modèles')), TIMEOUT_MS);
            this.#waiting.set(id, { resolve, reject, timer });
            child.send({ id, samples, needsText, isSecond }, (err) => err && this.#stop(child, err));
        });
    }

    stop() {
        if (this.#child) this.#stop(this.#child, new Error('Commande vocale arrêtée'));
    }

    #start() {
        clearTimeout(this.#idle);
        this.#idle = setTimeout(() => this.stop(), IDLE_MS).unref();
        if (this.#child) return this.#child;
        const child = fork(path.join(__dirname, 'ecoute.js'), {
            serialization: 'advanced',
            execArgv: ['--expose-gc'],
            stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
            // Ni la clé des jetons ni l'adresse de la base : du code natif n'en a pas besoin. TOKEN_SECRET : config.js l'exige.
            env: { PATH: process.env.PATH, TOKEN_SECRET: 'inutile', VOIX_MODELES: require('../../config').VOIX_MODELES },
        });
        let journal = '';
        child.stderr.on('data', (part) => { journal = (journal + part).slice(-2000); });
        child.on('message', (message) => this.#receive(message));
        child.on('error', (err) => this.#stop(child, err));
        child.on('exit', (code, signal) => this.#stop(child, new Error(`Commande vocale arrêtée (${signal ?? code}) : ${journal}`)));
        // Ne retient pas l'API à l'arrêt.
        child.unref();
        child.channel?.unref();
        child.stderr.unref?.();
        this.#child = child;
        return child;
    }

    #receive({ id, text, print, error }) {
        const waiting = this.#waiting.get(id);
        if (!waiting) return;
        this.#waiting.delete(id);
        clearTimeout(waiting.timer);
        if (error) waiting.reject(new Error(error));
        else waiting.resolve({ text, print });
    }

    #stop(child, err) {
        if (child !== this.#child) return;
        this.#child = null;
        clearTimeout(this.#idle);
        child.kill();
        for (const { reject, timer } of this.#waiting.values()) {
            clearTimeout(timer);
            reject(err);
        }
        this.#waiting.clear();
    }
}

exports.LocalEar = LocalEar;
