// Une carte ESP8266 simulée : elle parle à l'API exactement comme une vraie (voir PROTOCOLE-CARTE.md).
//   CARD_KEY=… npm run carte        puis « plafond » + Entrée : appuyer sur l'interrupteur mural de cette lampe
const REQUEST_TIMEOUT_MS = 3000;
const RETRY_MS = 5000;

const LAMPS = [
    { id: 'plafond', name: 'Plafonnier', isActive: false },
    { id: 'chevet', name: 'Lampe de chevet', isActive: false },
    { id: 'bande', name: 'Bande LED', isActive: false, color: '#ffb066', brightness: 60 },
];

class SimulatedCard {
    #timer;
    #running = false;

    constructor({ url, key, id = 'simulee', lamps = LAMPS, log = () => {} }) {
        Object.assign(this, { url, key, id, log, lamps: lamps.map((lamp) => ({ ...lamp })) });
    }

    // Un échange : donner l'état réel, exécuter les ordres reçus. Rend le délai avant le prochain.
    async sync() {
        const res = await fetch(`${this.url}/api/v1/card/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Card-Key': this.key },
            body: JSON.stringify({ protocol: 1, card: this.id, lamps: this.lamps }),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
        const { orders, nextSyncMs } = await res.json();
        for (const { id, ...changes } of orders) this.#set(id, changes, 'ordre de l’API');
        // Un ordre vient d'être exécuté : le confirmer tout de suite.
        return orders.length > 0 ? 0 : nextSyncMs;
    }

    // L'interrupteur mural : la lampe change sans que l'API l'ait demandé.
    press(id) {
        const lamp = this.lamps.find((l) => l.id === id);
        if (!lamp) return false;
        this.#set(id, { isActive: !lamp.isActive }, 'interrupteur');
        return true;
    }

    start() {
        if (this.#running) return;
        this.#running = true;
        const loop = async () => {
            let delay = RETRY_MS;
            try {
                delay = await this.sync();
            } catch (err) {
                this.log(`échange raté (${err.cause?.code || err.message}), nouvel essai dans ${RETRY_MS / 1000} s`);
            }
            if (this.#running) this.#timer = setTimeout(loop, delay);
        };
        loop();
    }

    stop() {
        this.#running = false;
        clearTimeout(this.#timer);
    }

    // Ne change que les réglages donnés : une bande éteinte garde sa couleur et son intensité.
    #set(id, changes, why) {
        const lamp = this.lamps.find((l) => l.id === id);
        if (!lamp) return;
        const changed = Object.keys(changes).filter((setting) => setting in lamp && lamp[setting] !== changes[setting]);
        for (const setting of changed) lamp[setting] = changes[setting];
        const done = {
            isActive: () => (lamp.isActive ? 'allumée' : 'éteinte'),
            color: () => `couleur ${lamp.color}`,
            brightness: () => `intensité ${lamp.brightness} %`,
        };
        if (changed.length > 0) this.log(`${lamp.name} : ${changed.map((setting) => done[setting]()).join(', ')} (${why})`);
    }
}

function main() {
    const key = process.env.CARD_KEY;
    if (!key) {
        console.error("Variable d'environnement CARD_KEY manquante : la même que celle de l'API (voir API/README.md)");
        process.exitCode = 2;
        return;
    }
    const url = process.env.API_URL || 'http://127.0.0.1:7000';
    const card = new SimulatedCard({ url, key, id: process.env.CARD_ID, log: (line) => console.log('Carte :', line) });
    card.start();
    const ids = card.lamps.map((lamp) => lamp.id).join(', ');
    console.log(`Carte simulée « ${card.id} » vers ${url}. Interrupteurs : ${ids} (+ Entrée).`);
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
        if (line.trim() && !card.press(line.trim())) console.log(`Lampe inconnue. Interrupteurs : ${ids}`);
    });
}

if (require.main === module) main();

module.exports = { SimulatedCard };
