// La réponse aux questions de questions.js, lue dans l'état de la maison à l'instant même. Rien ici ne donne d'ordre.
const Lumos = require('../models/lumos.model');
const Minuterie = require('../models/minuterie.model');
const Porte = require('../models/porte.model');
const Prise = require('../models/prise.model');
const { tellMinutes } = require('./durees');
const { tellPresence } = require('./apercevoir');
const { tellWindows } = require('./deviner');
const { tellPlugs } = require('./expliquer');
const { tellJournal } = require('./raconter');
const { tellVisits } = require('./guetter');
const { tellClimate } = require('./relever');
const { tellAlarms, tellSchedules } = require('./prevoir');
const { tellAlerts, tellDevice } = require('./signaler');

// Une lampe ou une prise.
const isOn = ({ wanted, isActive }) => wanted?.isActive ?? isActive;
const isSame = (lamp, target) => (target.room === null ? lamp.card === target.lamp.card && lamp.id === target.lamp.id : Lumos.isInRoom(lamp, target.room));
const { nameOf } = Minuterie;
const namesOf = (targets) => [...new Set(targets.map(nameOf))].join(', ');
// Pour toute la maison (targets null), la pièce aide à trouver l'appareil.
const tellDevices = (list, targets) => list.map(({ name, room }) => (targets === null && room ? `${name} (${room})` : name)).join(', ');
const findPlugs = (targets) => Prise.findAll().filter((plug) => targets === null || targets.some(({ room }) => room !== null && Lumos.isInRoom(plug, room)));

// Après « éteins tout », qui n'éteint que les lampes : les prises qui tournent encore, ou dont on ne sait rien. Vide s'il n'y en a pas.
exports.tellStillRunning = function (targets) {
    const plugs = findPlugs(targets);
    const running = plugs.filter((plug) => plug.isOnline && isOn(plug));
    const lost = plugs.filter((plug) => !plug.isOnline);
    return [
        running.length > 0 && ` Toujours en marche : ${tellDevices(running, targets)}.`,
        lost.length > 0 && ` Carte hors ligne, état inconnu : ${tellDevices(lost, targets)}.`,
    ].filter(Boolean).join('');
};

// withPlugs : la question porte sur « tout » ou « ce qui », pas sur les lampes seulement ; un ventilateur qui tourne compte alors aussi.
function tellLamps({ targets, asked, isEvery, withPlugs = false }) {
    const lamps = Lumos.findAll().filter((lamp) => targets === null || targets.some((target) => isSame(lamp, target)));
    const plugs = withPlugs ? findPlugs(targets) : [];
    if (lamps.length + plugs.length === 0) return "Aucune lampe ne s'est annoncée.";
    const tell = (list) => tellDevices(list, targets);
    const isOnline = (device) => device.isOnline;
    const lit = lamps.filter((lamp) => lamp.isOnline && isOn(lamp));
    const dark = lamps.filter((lamp) => lamp.isOnline && !isOn(lamp));
    const running = plugs.filter((plug) => plug.isOnline && isOn(plug));
    const stopped = plugs.filter((plug) => plug.isOnline && !isOn(plug));
    const lost = [...lamps, ...plugs].filter((device) => !isOnline(device));
    const isLampLost = !lamps.every(isOnline);
    const unknown = lost.length > 0 ? ` Carte hors ligne, état inconnu : ${tell(lost)}.` : '';
    if (![...lamps, ...plugs].some(isOnline)) return unknown.trim();

    // « Le salon et la chambre sont-ils allumés ? » : ni oui ni non si l'un l'est et pas l'autre.
    const isMixed = targets?.length > 1 && lit.length > 0 && dark.length > 0;
    let yes = null;
    // « Tout est allumé ? » ne demande pas que les appareils tournent, comme « allume tout » ne les lance pas.
    if (asked === 'on' && isEvery) yes = dark.length > 0 ? false : isLampLost || lit.length === 0 ? null : true;
    else if (asked === 'on') yes = lit.length + running.length > 0 ? true : lost.length > 0 ? null : false;
    if (asked === 'off') yes = lit.length + running.length > 0 ? false : lost.length > 0 ? null : true;
    if (isMixed) yes = null;

    const tellsDark = isMixed || (asked === 'on' && isEvery && dark.length > 0);
    let told;
    if (lit.length > 0) {
        told = [`allumé : ${tell(lit)}`, running.length > 0 && `en marche : ${tell(running)}`, tellsDark && `éteint : ${tell(dark)}`].filter(Boolean).join(' ; ');
    } else if (running.length > 0) {
        told = `${dark.length > 0 ? `aucune lampe allumée${isLampLost ? ' ailleurs' : ''}, mais ` : ''}en marche : ${tell(running)}`;
    } else if (targets !== null) {
        told = `éteint : ${tell([...dark, ...stopped])}`;
    } else {
        // Toutes éteintes : inutile de les nommer toutes. Une seule sans nouvelles, et « tout » serait de trop. Les lampes seules demandées : un appareil peut tourner.
        const nothing = withPlugs ? "rien d'allumé" : 'aucune lampe allumée';
        told = lost.length > 0 ? `${nothing} ailleurs` : withPlugs ? 'tout est éteint' : nothing;
    }
    const sentence = yes === null ? told[0].toUpperCase() + told.slice(1) : `${yes ? 'Oui' : 'Non'}, ${told}`;
    return `${sentence}.${unknown}`;
}

async function tellDoor({ asked }) {
    const { isLocked, isOnline, lockMinutesLeft } = await Porte.look();
    if (!isOnline || isLocked === null) {
        return `La serrure ne répond pas : je ne sais pas si la porte est verrouillée.${isLocked === null ? '' : ` Au dernier contact, elle ${isLocked ? "l'était" : "ne l'était pas"}.`}`;
    }
    // La serrure ne sait que cela : une porte pas verrouillée peut être tirée.
    const state = `la porte ${isLocked ? 'est verrouillée' : "n'est pas verrouillée"}`;
    const answer = asked === null ? `L${state.slice(1)}` : `${isLocked === (asked === 'locked') ? 'Oui' : 'Non'}, ${state}`;
    const soon = !isLocked && lockMinutesLeft !== null ? `, elle le sera dans ${lockMinutesLeft} min` : '';
    return `${answer}${soon}.`;
}

function tellTimers({ targets }) {
    const running = Minuterie.findAll();
    if (running.length === 0) return 'Aucune minuterie en cours.';
    // Une lampe s'éteint aussi avec sa pièce, et une pièce contient ses lampes. Une prise s'arrête seule, mais la pièce demandée la contient aussi.
    const lamps = Lumos.findAll();
    const isPlugIn = ({ plug }, { room }) => Boolean(plug && room) && Prise.findAll().some((known) => known.card === plug.card && known.id === plug.id && Lumos.isInRoom(known, room));
    const touches = (timer, target) => Minuterie.isSameTarget(timer, target) || isPlugIn(timer, target)
        || (!timer.plug && !target.plug && lamps.some((lamp) => isSame(lamp, timer) && isSame(lamp, target)));
    const chosen = running.filter((timer) => targets === null || targets.some((target) => touches(timer, target)));
    const tell = (timers) => timers.map((timer) =>
        `${nameOf(timer)} : ${timer.minutesLeft > 0 ? `s'éteint dans ${tellMinutes(timer.minutesLeft)}` : "l'heure est passée, la carte ne répond pas"}`).join(' ; ');
    if (chosen.length === 0) return `Pas de minuterie pour ${namesOf(targets)}. En cours : ${tell(running)}.`;
    return `${tell(chosen)}.`;
}

const TELL = { lamps: tellLamps, door: tellDoor, timers: tellTimers, alarms: tellAlarms, schedules: tellSchedules, alerts: tellAlerts, device: tellDevice, plugs: tellPlugs, climate: tellClimate, journal: tellJournal, visits: tellVisits, windows: tellWindows, presence: tellPresence };
// isAdmin : la réponse peut dire ce qui est réservé à un administrateur.
exports.answer = async (question, { isAdmin }) => ({ done: await TELL[question.about](question, { isAdmin }) });
