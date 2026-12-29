// Un robot aspirateur qui n'existe pas, avec l'interface décrite dans index.js. Pas de minuterie : à chaque question, il
// calcule ce qu'il a fait depuis la précédente. En mémoire : un redémarrage de l'API le remet chargé sur sa base.
const fail = require('../helpers/fail');

const CLEANING_MINUTES = 45;
const RETURN_MINUTES = 2;
// Par minute.
const DRAIN = 1;
const CHARGE = 0.5;
// En dessous, il ne part pas ; au travail, il rentre seul.
const MIN_START = 20;
const LOW = 15;

class SimulatedRobot {

    name = 'Robot aspirateur';
    isSimulated = true;
    #status = 'docked';
    #battery;
    #problem = null;
    // Minutes avant la fin du nettoyage ou du retour.
    #left = 0;
    #at = Date.now();
    #minuteMs;

    // minuteMs : la durée d'une de ses minutes ; la démo l'accélère.
    constructor({ battery = 100, minuteMs = 60_000 } = {}) {
        this.#battery = battery;
        this.#minuteMs = minuteMs;
    }

    read() {
        this.#advance();
        return { status: this.#status, battery: Math.round(this.#battery), problem: this.#problem };
    }

    start() {
        this.#advance();
        if (this.#problem) fail(409, `Robot bloqué : ${this.#problem}`);
        if (this.#status === 'cleaning') return;
        if (this.#battery < MIN_START) fail(409, `Batterie trop faible (${Math.round(this.#battery)} %)`);
        this.#become('cleaning', CLEANING_MINUTES);
    }

    stop() {
        this.#advance();
        if (this.#status === 'cleaning' || this.#status === 'returning') this.#become('idle');
    }

    dock() {
        this.#advance();
        if (this.#problem) fail(409, `Robot bloqué : ${this.#problem}`);
        if (this.#status === 'cleaning' || this.#status === 'idle') this.#become('returning', RETURN_MINUTES);
    }

    // Quelqu'un ou quelque chose le bloque, puis le libère : il reste où il est.
    block(problem) {
        this.#advance();
        this.#problem = problem;
        this.#become('error');
    }

    release() {
        this.#advance();
        this.#problem = null;
        this.#become('idle');
    }

    #become(status, left = 0) {
        this.#status = status;
        this.#left = left;
    }

    #advance() {
        const now = Date.now();
        let minutes = Math.max(0, now - this.#at) / this.#minuteMs;
        this.#at = now;
        if (this.#status === 'cleaning') {
            const spent = Math.min(minutes, this.#left, Math.max(0, this.#battery - LOW) / DRAIN);
            const isOver = spent < minutes || spent === this.#left;
            minutes -= this.#work(spent);
            if (isOver) this.#become('returning', RETURN_MINUTES);
        }
        if (this.#status === 'returning') {
            minutes -= this.#work(Math.min(minutes, this.#left));
            if (this.#left <= 0) this.#become('docked');
        }
        if (this.#status === 'docked') this.#battery = Math.min(100, this.#battery + minutes * CHARGE);
    }

    #work(minutes) {
        this.#left -= minutes;
        this.#battery = Math.max(0, this.#battery - minutes * DRAIN);
        return minutes;
    }
}

exports.SimulatedRobot = SimulatedRobot;
