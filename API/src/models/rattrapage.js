// Les lampes qu'une ambiance lancée seule n'a pas encore réglées : leur carte ne répondait pas, ou l'ordre s'est perdu. Suivies jusqu'à
// ce que la carte confirme, et réglées à son retour, sauf si quelqu'un y a touché entre-temps. L'horaire garde la liste en base et dit
// quand arrêter (horaire.model.js) ; ici, seulement ce qu'il faut faire de chaque lampe.
const Lumos = require('./lumos.model');

const keyOf = ({ card, id }) => `${card}/${id}`;
const known = () => new Map(Lumos.findAll().map((lamp) => [keyOf(lamp), lamp]));

// Juste après l'ordre donné à toutes, avant toute attente. seen : l'état d'avant l'ordre, null si la carte n'est pas revenue depuis le démarrage de l'API.
exports.follow = function (lamps, missed) {
    const all = known();
    const lost = new Set(missed.map(keyOf));
    return lamps
        // En ligne et refusée : elle n'a pas ce réglage, attendre n'y changera rien.
        .filter((lamp) => !(lost.has(keyOf(lamp)) && all.get(keyOf(lamp))?.isOnline))
        .map(({ card, id, ...settings }) => {
            const { isActive, color, brightness } = all.get(keyOf({ card, id })) ?? {};
            return {
                card, id, settings: Lumos.readSettings(settings),
                seen: isActive === undefined ? null : { isActive, color, brightness },
                isAway: lost.has(keyOf({ card, id })), refusals: Lumos.refusalsOf({ card, id }),
            };
        });
};

// Relues en base : ce qui s'est passé pendant l'arrêt se lit dans l'état de la lampe, comparé à seen.
exports.recall = (lamps) => lamps.map((lamp) => ({ ...lamp, isAway: true, refusals: Lumos.refusalsOf(lamp) }));

// Éteinte, seul un ordre d'allumer ou d'éteindre compte : les règles et les réveils lui rendent alors son intensité et sa couleur.
const isTouched = (lamp, seen) =>
    lamp.isActive !== seen.isActive || (lamp.isActive && (lamp.color !== seen.color || lamp.brightness !== seen.brightness));
const isContrary = ({ isActive, wanted }, settings) =>
    (isActive || 'isActive' in wanted) && Object.entries(wanted).some(([name, value]) => settings[name] !== value);

// « wait », ou ce qui met fin au suivi : « done », « touched » (quelqu'un y a touché), « refused » (voulue autrement, mais injoignable), « failed ».
function settle(entry, lamp) {
    // Un ordre refusé depuis, carte muette : une autre ambiance, la voix ou la page. Le dernier demandé l'emporte, même manqué.
    if (Lumos.refusalsOf(entry) !== entry.refusals) return 'refused';
    if (!lamp?.isOnline) {
        entry.isAway = true;
        return 'wait';
    }
    const { settings, seen } = entry;
    if (lamp.wanted && isContrary(lamp, settings)) return 'touched';
    if (Object.entries(settings).every(([name, value]) => lamp[name] === value)) return lamp.wanted ? 'wait' : 'done';
    // Carte restée là : l'ordre est en route, ou il a été suivi puis défait.
    if (!entry.isAway) return lamp.wanted ? 'wait' : 'touched';
    if (seen && isTouched(lamp, seen)) return 'touched';
    try {
        Lumos.order(entry.card, entry.id, settings);
    } catch (err) {
        if (!err.status) throw err;
        return 'failed';
    }
    entry.isAway = false;
    return 'ordered';
}

// Rend celles encore à suivre (left), celles dont l'ordre vient de partir (ordered) et celles qui ne manquent plus (settled).
exports.run = function (entries) {
    const lamps = known();
    const result = { left: [], ordered: [], settled: [] };
    for (const entry of entries) {
        const outcome = settle(entry, lamps.get(keyOf(entry)));
        if (outcome === 'wait' || outcome === 'ordered') result.left.push(entry);
        if (outcome === 'ordered') result.ordered.push(entry);
        if (['ordered', 'done', 'touched'].includes(outcome)) result.settled.push(entry);
    }
    return result;
};

exports.without = (entries, others) => {
    const keys = new Set(others.map(keyOf));
    return entries.filter((entry) => !keys.has(keyOf(entry)));
};
