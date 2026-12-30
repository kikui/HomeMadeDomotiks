// Les ordres de sauts.js, d'après les horaires de la maison. Un jour ou un nom mal entendu ferait sauter le mauvais lancement : la voix ne fait
// que proposer, et rien ne change avant qu'on ait lu ce qui saute, son jour et son heure, et confirmé.
const { isDay, momentOf, shiftDay } = require('../helpers/clock');
const fail = require('../helpers/fail');
const Absence = require('../models/absence.model');
const Ambiance = require('../models/ambiance.model');
const Horaire = require('../models/horaire.model');
const { FURTHEST_DAYS, NIGHT_MS, dayOf, tellDay, tellTime } = require('./reveiller');

// Un horaire par jour de la semaine, tous à la fois : bien assez.
const MAX_AT_ONCE = 100;
// De quelle heure à quelle heure, « 28:00 » : 4 h le lendemain, la nuit n'est pas finie avant.
const DAY_END = '28:00';
const HOURS = { morning: ['04:00', '12:00'], afternoon: ['12:00', '18:00'], evening: ['16:00', DAY_END] };

const today = () => momentOf(Date.now()).slice(0, 10);
const nameOf = ({ action, ambiance }, names) => (action === 'robot' ? 'robot aspirateur' : names.get(ambiance) ?? 'ambiance supprimée');

// Ce qui se lancera d'ici là, sauté ou non, dans l'ordre : [{ id, day, moment, name, isSkipped, isLate, … }].
async function findAhead() {
    const names = new Map((await Ambiance.findAll()).map(({ id, name }) => [id, name]));
    return Horaire.findUntil(shiftDay(today(), FURTHEST_DAYS)).sort((a, b) => a.at - b.at).map((one) => ({
        id: one.id, day: one.on, action: one.action, ambiance: one.ambiance, moment: momentOf(one.at), name: nameOf(one, names), isSkipped: one.state === 'skipped',
    }));
}

// Les moments dits : [du, au[, « AAAA-MM-JJ HH:MM ».
function rangeOf(day, part) {
    const [from, to] = HOURS[part] ?? ['04:00', DAY_END];
    return [`${day} ${from}`, to === DAY_END ? `${shiftDay(day, 1)} 04:00` : `${day} ${to}`];
}

const tell = (list) => {
    const byDay = Map.groupBy(list, ({ moment }) => moment.slice(0, 10));
    return [...byDay].map(([day, those]) => `${tellDay(day)}, ${those.map(({ moment, name }) => `à ${tellTime(moment.slice(11))} : ${name}`).join(', ')}`).join(' ; ');
};

// Rend { done, proposal } : la phrase à montrer, et ce que confirm() attend, si quelque chose est à confirmer.
exports.answer = async function ({ action, what, day: said, part }) {
    const isSkip = action === 'skip';
    const asked = (await findAhead()).filter((one) => what === null || (one.action === what.action && (what.action === 'robot' || one.ambiance === what.id)));
    let found;
    let day = null;
    if (said === null) {
        // Le prochain, même déjà sauté : le dire deux fois n'en saute pas deux.
        const next = asked.find(({ isSkipped }) => isSkip || isSkipped);
        found = next ? [next] : [];
    } else {
        const evening = momentOf(Date.now() - NIGHT_MS).slice(0, 10);
        // Passé minuit, « ce soir » est la soirée qui finit, ou celle qui vient si plus rien n'est prévu avant 4 h.
        for (day of said === 'today' ? [...new Set([evening, today()])] : [dayOf(said)]) {
            const [from, to] = rangeOf(day, part);
            found = asked.filter(({ moment }) => moment >= from && moment < to);
            if (found.length > 0) break;
        }
    }
    const about = what ? ` pour ${what.name ?? 'le robot aspirateur'}` : '';
    if (found.length === 0) {
        if (day === null) return { done: isSkip ? 'Aucun horaire prévu.' : 'Aucun horaire sauté.' };
        const next = asked.find(({ isSkipped }) => !isSkipped);
        const when = { morning: ' au matin', afternoon: ' l’après-midi', evening: ' au soir' }[part] ?? '';
        return { done: `Aucun horaire prévu${about} ${tellDay(day)}${when}.${next ? ` Le prochain : ${tell([next])}.` : ''}` };
    }
    const chosen = found.filter(({ isSkipped }) => isSkipped !== isSkip);
    if (chosen.length === 0) return { done: isSkip ? `Déjà sauté : ${tell(found)}.` : `Rien à rétablir, c’est bien prévu : ${tell(found)}.` };
    const notes = [
        isSkip && 'Les autres jours ne changent pas.',
        Absence.isActive() && 'Le mode absence est activé : tant qu’il dure, aucun horaire ne se lance.',
    ].filter(Boolean);
    return {
        done: [`${isSkip ? 'Sauter une seule fois' : 'Rétablir'} : ${tell(chosen)}.`, ...notes, 'À confirmer.'].join(' '),
        proposal: { action, horaires: chosen.map(({ id, day: on }) => ({ id, day: on })) },
    };
};

// proposal : comme answer() l'a rendue, mais elle revient du navigateur ; by : { how, user }, pour le journal. Rend { done }.
exports.confirm = async function (proposal, by) {
    const { action, horaires } = proposal ?? {};
    if (action !== 'skip' && action !== 'restore') fail(400, "action : 'skip' ou 'restore'");
    if (!Array.isArray(horaires) || horaires.length === 0 || horaires.length > MAX_AT_ONCE
        || !horaires.every((one) => typeof one?.id === 'string' && isDay(one.day))) fail(400, `horaires : de 1 à ${MAX_AT_ONCE} { id, day }, day : AAAA-MM-JJ`);
    // Tous ou aucun : l'heure a pu passer, ou l'horaire changer, depuis la proposition.
    const ahead = await findAhead();
    const chosen = horaires.map(({ id, day }) => ahead.find((one) => one.id === id && one.day === day)
        ?? fail(409, 'Trop tard : l’heure est passée, ou cet horaire a changé. Rien n’est modifié.'));
    for (const { id, day } of chosen) await Horaire.setSkipped(id, { day, isSkipped: action === 'skip' }, by);
    return { done: `${action === 'skip' ? 'Sauté une seule fois' : 'Rétabli'} : ${tell(chosen)}.` };
};
