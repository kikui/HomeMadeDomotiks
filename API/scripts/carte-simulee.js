// Une carte ESP8266 simulée : elle parle à l'API exactement comme une vraie (voir PROTOCOLE-CARTE.md).
//   CARD_KEY=… npm run carte        puis « plafond » + Entrée : appuyer sur l'interrupteur mural de cette lampe ;
//                                     « salon » + Entrée : quelqu'un entre dans la pièce, ou en sort ;
//                                     « ventilateur » + Entrée : le bouton de la prise ; « salon 29 » : il y fait 29 °C
const REQUEST_TIMEOUT_MS = 3000;
const RETRY_MS = 5000;

const LAMPS = [
    { id: 'plafond', name: 'Plafonnier', room: 'Salon', isActive: false },
    { id: 'chevet', name: 'Lampe de chevet', room: 'Chambre', isActive: false },
    { id: 'bande', name: 'Bande LED', room: 'Salon', isActive: false, color: '#ffb066', brightness: 60 },
];

// Des prises commandées, jamais un chauffage.
const PLUGS = [
    { id: 'ventilateur', name: 'Ventilateur', room: 'Salon', kind: 'fan', isActive: false },
    { id: 'deshumidificateur', name: 'Déshumidificateur', room: 'Salle de bain', kind: 'dehumidifier', isActive: false },
];

// Des mesures inventées mais plausibles, calculées depuis l'heure : la démo en tire aussi son historique.
const between = (hour, ...ranges) => ranges.some(([start, end]) => hour >= start && hour < end);
function simulate({ temperature, humidity, presence, shower }) {
    return (date) => {
        const hour = date.getHours() + date.getMinutes() / 60;
        const day = date.getTime() / 86_400_000;
        // Plus chaud en fin d'après-midi, un peu différent chaque jour.
        const wave = Math.sin((hour - 11) / 12 * Math.PI) + 0.5 * Math.sin(day * 1.7);
        const steam = shower && hour >= shower ? 25 * Math.exp(-(hour - shower) * 1.5) : 0;
        return {
            presence: between(hour, ...presence),
            temperature: Math.round((temperature + wave + steam / 12) * 10) / 10,
            humidity: Math.round(humidity - 3 * wave + steam),
        };
    };
}

// read : date → mesures, comme les donnerait le capteur de la pièce.
const SENSORS = [
    { id: 'salon', room: 'Salon', read: simulate({ temperature: 20, humidity: 45, presence: [[7.5, 8.5], [12, 13.5], [18, 22.75]] }) },
    { id: 'chambre', room: 'Chambre', read: simulate({ temperature: 18, humidity: 50, presence: [[0, 7], [22.75, 24]] }) },
    { id: 'salle-de-bain', room: 'Salle de bain', read: simulate({ temperature: 21, humidity: 55, presence: [[7, 7.5], [22.5, 22.75]], shower: 7 }) },
];

class SimulatedCard {
    #timer;
    #running = false;
    // Capteur → mesures changées à la main.
    #forced = new Map();
    // Prise → l'instant où la couper sans attendre l'API. En mémoire : au redémarrage, son relais est ouvert.
    stops = new Map();

    constructor({ url, key, id = 'simulee', lamps = LAMPS, sensors = SENSORS, plugs = [], log = () => {} }) {
        Object.assign(this, { url, key, id, log, sensors, lamps: lamps.map((lamp) => ({ ...lamp })), plugs: plugs.map((plug) => ({ ...plug })) });
    }

    // Un échange : donner l'état réel et les mesures, exécuter les ordres reçus. Rend le délai avant le prochain.
    async sync() {
        this.#stopDue();
        const plugs = this.plugs.length > 0 ? { plugs: this.plugs } : {};
        const { orders, plugOrders = [], plugStops = [], nextSyncMs } = await this.exchange({ protocol: 1, card: this.id, lamps: this.lamps, sensors: this.measure(), ...plugs });
        for (const { id, ...changes } of orders) this.#set(this.lamps, id, changes, 'ordre de l’API');
        for (const { id, ...changes } of plugOrders) this.#set(this.plugs, id, changes, 'ordre de l’API');
        // La liste entière à chaque réponse : une minuterie annulée n'y est plus. Sans réponse, la dernière reçue vaut toujours.
        this.stops = new Map(plugStops.map(({ id, inMs }) => [id, Date.now() + inMs]));
        // Un ordre vient d'être exécuté : le confirmer tout de suite.
        return orders.length + plugOrders.length > 0 ? 0 : nextSyncMs;
    }

    // Avant chaque essai, réussi ou non : une prise allumée pour un temps s'arrête même si l'API ne répond plus.
    #stopDue() {
        for (const [id, at] of this.stops) {
            if (Date.now() < at) continue;
            this.stops.delete(id);
            this.#set(this.plugs, id, { isActive: false }, 'fin du temps choisi');
        }
    }

    // Le message part, la réponse revient. La semaine simulée le remplace pour se passer du réseau.
    async exchange(message) {
        const res = await fetch(`${this.url}/api/v1/card/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Card-Key': this.key },
            body: JSON.stringify(message),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
        return res.json();
    }

    // L'interrupteur mural, ou le bouton de la prise : elle change sans que l'API l'ait demandé.
    press(id) {
        const list = [this.lamps, this.plugs].find((all) => all.some((one) => one.id === id));
        if (!list) return false;
        const isActive = !list.find((one) => one.id === id).isActive;
        this.#set(list, id, { isActive }, 'interrupteur');
        // Arrêtée par quelqu'un, le temps choisi ne vaut plus : rallumée ensuite, elle le reste.
        if (list === this.plugs && !isActive) this.stops.delete(id);
        return true;
    }

    // Quelqu'un entre dans la pièce, ou en sort : la présence ne suit plus l'heure.
    walk(id) {
        const sensor = this.measure().find((s) => s.id === id);
        if (!sensor) return false;
        this.feel(id, { presence: !sensor.presence });
        this.log(`${sensor.room} : ${sensor.presence ? 'plus personne' : 'quelqu’un'}`);
        return true;
    }

    // Il fait chaud, ou humide, dans la pièce : ces mesures ne suivent plus l'heure.
    feel(id, measures) {
        if (!this.sensors.some((sensor) => sensor.id === id)) return false;
        this.#forced.set(id, { ...this.#forced.get(id), ...measures });
        return true;
    }

    measure() {
        const now = new Date();
        return this.sensors.map(({ id, room, read }) => ({ id, room, ...read(now), ...this.#forced.get(id) }));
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
    #set(list, id, changes, why) {
        const lamp = list.find((l) => l.id === id);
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
    const card = new SimulatedCard({ url, key, id: process.env.CARD_ID, plugs: PLUGS, log: (line) => console.log('Carte :', line) });
    card.start();
    const names = (list) => list.map(({ id }) => id).join(', ');
    const help = `Interrupteurs : ${names([...card.lamps, ...card.plugs])}. Entrer ou sortir : ${names(card.sensors)} ; « salon 29 » : 29 °C.`;
    console.log(`Carte simulée « ${card.id} » vers ${url}. ${help} (+ Entrée)`);
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
        const id = line.trim();
        const [, room, degrees] = /^(\S+) (\d{1,2})$/.exec(id) ?? [];
        if (room && card.feel(room, { temperature: Number(degrees) })) return;
        if (id && !card.press(id) && !card.walk(id)) console.log(`Inconnu. ${help}`);
    });
}

if (require.main === module) main();

module.exports = { SimulatedCard, SENSORS, PLUGS };
