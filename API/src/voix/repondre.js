// La réponse aux questions de questions.js, lue dans l'état de la maison à l'instant même. Rien ici ne donne d'ordre.
const Lumos = require('../models/lumos.model');
const Minuterie = require('../models/minuterie.model');
const Porte = require('../models/porte.model');
const { tellMinutes } = require('./durees');
const { tellPlugs } = require('./expliquer');
const { tellAlarms, tellSchedules } = require('./prevoir');
const { tellAlerts, tellDevice } = require('./signaler');

const isOn = (lamp) => lamp.wanted?.isActive ?? lamp.isActive;
const isSame = (lamp, target) => (target.room === null ? lamp.card === target.lamp.card && lamp.id === target.lamp.id : Lumos.isInRoom(lamp, target.room));
const nameOf = ({ lamp, room }) => room ?? Lumos.nameOf(lamp);
const namesOf = (targets) => [...new Set(targets.map(nameOf))].join(', ');

function tellLamps({ targets, asked, isEvery }) {
    const lamps = Lumos.findAll().filter((lamp) => targets === null || targets.some((target) => isSame(lamp, target)));
    if (lamps.length === 0) return "Aucune lampe ne s'est annoncée.";
    // Pour toute la maison, la pièce aide à trouver la lampe.
    const tell = (list) => list.map(({ name, room }) => (targets === null && room ? `${name} (${room})` : name)).join(', ');
    const known = lamps.filter((lamp) => lamp.isOnline);
    const lost = lamps.filter((lamp) => !lamp.isOnline);
    const lit = known.filter(isOn);
    const dark = known.filter((lamp) => !isOn(lamp));
    const unknown = lost.length > 0 ? ` Carte hors ligne, état inconnu : ${tell(lost)}.` : '';
    if (known.length === 0) return unknown.trim();

    const facts = lit.length > 0 ? `allumé : ${tell(lit)}` : `éteint : ${tell(dark)}`;
    // Toutes éteintes : inutile de les nommer toutes. Une seule sans nouvelles, et « tout » serait de trop.
    const state = lit.length === 0 && targets === null && lost.length === 0 ? 'tout est éteint' : lit.length === 0 && targets === null ? "rien d'allumé ailleurs" : facts;
    // « Le salon et la chambre sont-ils allumés ? » : ni oui ni non si l'un l'est et pas l'autre.
    const isMixed = targets?.length > 1 && lit.length > 0 && dark.length > 0;
    let yes = null;
    if (asked === 'on') yes = isEvery ? (dark.length > 0 ? false : lost.length > 0 ? null : true) : lit.length > 0 ? true : lost.length > 0 ? null : false;
    if (asked === 'off') yes = lit.length > 0 ? false : lost.length > 0 ? null : true;
    if (isMixed) yes = null;
    const told = (asked === 'on' && isEvery && dark.length > 0 && lit.length > 0) || isMixed ? `allumé : ${tell(lit)} ; éteint : ${tell(dark)}` : state;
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
    // Une lampe s'éteint aussi avec sa pièce, et une pièce contient ses lampes.
    const lamps = Lumos.findAll();
    const touches = (timer, target) => Minuterie.isSameTarget(timer, target) || lamps.some((lamp) => isSame(lamp, timer) && isSame(lamp, target));
    const chosen = running.filter((timer) => targets === null || targets.some((target) => touches(timer, target)));
    const tell = (timers) => timers.map((timer) =>
        `${nameOf(timer)} : ${timer.minutesLeft > 0 ? `s'éteint dans ${tellMinutes(timer.minutesLeft)}` : "l'heure est passée, la carte ne répond pas"}`).join(' ; ');
    if (chosen.length === 0) return `Pas de minuterie pour ${namesOf(targets)}. En cours : ${tell(running)}.`;
    return `${tell(chosen)}.`;
}

const TELL = { lamps: tellLamps, door: tellDoor, timers: tellTimers, alarms: tellAlarms, schedules: tellSchedules, alerts: tellAlerts, device: tellDevice, plugs: tellPlugs };
exports.answer = async (question) => ({ done: await TELL[question.about](question) });
