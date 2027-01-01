// Une température qui chute d'un coup, comme fenêtre restée ouverte : le calcul seul, pour un capteur ; alerte.model.js le fait avancer, prévient et le garde en base.
// Pas de capteur de fenêtre dans la maison : on ne fait que le supposer.

// En minutes. La chute se mesure depuis le plus chaud de cette durée : plus lent, c'est la nuit, ou le chauffage coupé.
const WINDOW_MINUTES = 30;
// Ouvrir un moment pour aérer ne doit prévenir personne : une fois refermé, l'air se réchauffe vite au contact des murs.
const HOLD_MINUTES = 10;
// En °C. Remontée d'autant depuis le plus froid : c'est refermé.
const RISE = 1;
// À cette température ou plus, rien à craindre : l'été, on ouvre exprès le soir ; après une douche ou le four, la pièce retombe seule, et l'alerte y resterait des heures.
const WARM = 19;
// Encore aussi chaud qu'avant, à cela près : la chute n'a pas commencé.
const FLAT = 0.5;

const round = (value) => Math.round(value * 10) / 10;

// from : ce qui a été mesuré avant ne compte plus (0 : tout compte) ; slots : minute → la plus basse mesure de cette minute, pour qu'une seule mesure folle, trop
// haute, ne fasse pas une chute ; drop : la chute en cours, { since, high, low, noticedAt }, ou null.
exports.fresh = ({ from = 0, drop = null } = {}) => ({ from, drop, slots: new Map() });

function note({ from, slots }, value, at, minuteMs) {
    if (at < from) return;
    const slot = Math.floor(at / minuteMs);
    slots.set(slot, Math.min(slots.get(slot) ?? Infinity, value));
}

// Les points d'avant un redémarrage : [{ at, length, value }], length en ms.
exports.recall = function (track, points, now, minuteMs) {
    for (const { at, length, value } of points) {
        for (let time = Math.max(at, now - WINDOW_MINUTES * minuteMs); at >= track.from && time < Math.min(at + length, now); time += minuteMs) note(track, value, time, minuteMs);
    }
};

// La chute de cette durée, même au chaud, où elle ne prévient personne.
function find({ slots }, value, now, limit, minuteMs) {
    const high = Math.max(...slots.values());
    if (round(high - value) < limit) return null;
    const lastWarm = Math.max(...[...slots].filter(([, one]) => round(high - one) <= FLAT).map(([slot]) => slot));
    return { since: Math.min(now, (lastWarm + 1) * minuteMs), high, low: value, noticedAt: now };
}

// Une mesure de plus. Rend true si la température vient de remonter : la chute, annoncée ou pas, est finie.
exports.follow = function (track, value, now, limit, minuteMs) {
    const { slots, drop } = track;
    for (const slot of slots.keys()) if (slot < Math.floor(now / minuteMs) - WINDOW_MINUTES) slots.delete(slot);
    note(track, value, now, minuteMs);
    if (!drop) {
        track.drop = limit === null || value >= WARM ? null : find(track, value, now, limit, minuteMs);
        return false;
    }
    drop.low = Math.min(drop.low, value);
    if (round(value - drop.low) < RISE) return false;
    // Le chaud d'avant la chute ne doit pas l'annoncer une seconde fois.
    Object.assign(track, exports.fresh({ from: now }));
    note(track, value, now, minuteMs);
    return true;
};

exports.isLong = ({ drop }, now, minuteMs) => drop !== null && now - drop.noticedAt >= HOLD_MINUTES * minuteMs;
// Le seuil a changé : cette chute le passe-t-elle encore ?
exports.isOver = ({ drop }, limit) => limit !== null && round(drop.high - drop.low) >= limit;
// Ce qui se sait à l'instant, sans rien changer : { drop, isRecent, isWarm, from, hasRisen }. drop : la chute suivie, sinon celle qui ne prévient pas (au chaud, seuil coupé) ; from : l'instant
// d'où comptent les mesures, null s'il y en a pour toute la durée ; hasRisen : c'est à cet instant que la température est remontée, sinon rien n'était mesuré avant.
exports.look = function (track, value, now, limit, minuteMs) {
    const first = Math.max(track.from, Math.min(now, ...track.slots.keys().map((slot) => slot * minuteMs)));
    // Après un redémarrage, les points relus vont de 5 en 5 minutes.
    const isWhole = now - first >= (WINDOW_MINUTES - 5) * minuteMs;
    return {
        drop: track.drop ?? (value === null ? null : find(track, value, now, limit, minuteMs)),
        isRecent: track.drop !== null && !exports.isLong(track, now, minuteMs),
        isWarm: track.drop === null && value !== null && value >= WARM,
        from: isWhole ? null : first,
        hasRisen: track.from > 0 && first - track.from <= 5 * minuteMs,
    };
};
Object.assign(exports, { WINDOW_MINUTES, WARM });
