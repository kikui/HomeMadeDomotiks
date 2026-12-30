// Les ordres de reveils.js, d'après l'heure qu'il est et les réveils déjà réglés. « Huit heures » s'entend parfois « dix heures », même en
// réécoutant (mesuré) : la voix ne fait donc que proposer, et rien n'est réglé ni coupé avant qu'on ait lu le jour et l'heure et confirmé.
const { dayText, isDay, isTime, momentOf, shiftDay, weekday } = require('../helpers/clock');
const fail = require('../helpers/fail');
const Absence = require('../models/absence.model');
const Lumos = require('../models/lumos.model');
const Reveil = require('../models/reveil.model');

const HOUR_MS = 60 * 60_000;
// Jusqu'à 4 h, la nuit n'est pas finie : à 0 h 30, « demain à 7 heures » est ce matin.
const NIGHT_MS = exports.NIGHT_MS = 4 * HOUR_MS;
// L'après-midi, « à 2 heures » peut être dans une heure (une sieste) ou cette nuit.
const [AFTERNOON_FROM, AFTERNOON_TO] = ['11:00', '18:00'];
const SOON_MINUTES = 3 * 60;
// Au plus loin : « lundi », dit un lundi.
const FURTHEST_DAYS = exports.FURTHEST_DAYS = 8;

const keyOf = ({ card, id }) => `${card}/${id}`;
const pad = (number) => String(number).padStart(2, '0');
const timeOf = (minute) => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
// « 7 h », « 6 h 45 »
const tellTime = exports.tellTime = (time) => `${Number(time.slice(0, 2))} h${time.endsWith(':00') ? '' : ` ${time.slice(3)}`}`;
const tellTimes = (times) => times.map(tellTime).join(', ');
const minuteOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

const tellDay = exports.tellDay = function (day) {
    const today = momentOf(Date.now()).slice(0, 10);
    const near = day === today ? "aujourd'hui, " : day === shiftDay(today, 1) ? 'demain, ' : '';
    return near + dayText(day);
};

// Le jour dit, « AAAA-MM-JJ » ; 1 : le prochain lundi, jamais aujourd'hui.
const dayOf = exports.dayOf = function (said) {
    const evening = momentOf(Date.now() - NIGHT_MS).slice(0, 10);
    if (said === 'tomorrow' || said === 'after') return shiftDay(evening, said === 'tomorrow' ? 1 : 2);
    return shiftDay(evening, (said - weekday(evening) + 6) % 7 + 1);
};

// Le prochain moment qui répond à la demande, toujours à venir.
function momentFor({ minute, isExact, day }) {
    const time = timeOf(minute);
    const [today, now] = momentOf(Date.now()).split(' ');
    if (day === null) {
        const later = minute + 12 * 60 - minuteOf(now);
        if (!isExact && now >= AFTERNOON_FROM && now < AFTERNOON_TO && later > 0 && later <= SOON_MINUTES) {
            fail(422, `${tellTime(time)} du matin, ou ${tellTime(timeOf(minute + 12 * 60))} ? Dites « du matin » ou « de l’après-midi ».`);
        }
        return `${time > now ? today : shiftDay(today, 1)} ${time}`;
    }
    // À 2 h du matin, « demain à 1 heure » n'est plus cette nuit.
    const first = dayOf(day);
    return `${`${first} ${time}` > `${today} ${now}` ? first : shiftDay(first, typeof day === 'number' ? 7 : 1)} ${time}`;
}

// La lampe dite ; sinon celle qui réveille d'habitude, la seule qui le puisse, ou la seule de la chambre.
function lampFor(targets) {
    const lamps = Lumos.findAll();
    const able = lamps.filter(({ brightness }) => brightness !== null);
    const which = (keys) => {
        const names = [...keys].map((key) => { const [card, id] = key.split('/'); return Lumos.nameOf({ card, id }); });
        fail(422, `Quelle lampe : ${names.join(', ')} ? Dites par exemple « réveille-moi à 7 heures avec ${names[0]} ».`);
    };
    if (targets) {
        const meant = lamps.filter((lamp) => targets.some(({ lamp: one, room }) => (room === null ? keyOf(one) === keyOf(lamp) : Lumos.isInRoom(lamp, room))));
        const possible = meant.filter((lamp) => able.includes(lamp));
        if (possible.length === 0) fail(422, `Un réveil veut une lampe à intensité réglable, pas : ${meant.map(({ name }) => name).join(', ')}.`);
        if (possible.length > 1) which(possible.map(keyOf));
        return possible[0];
    }
    const enabled = Reveil.findAll().filter(({ isEnabled }) => isEnabled);
    const usual = enabled.some(({ date }) => date === null) ? enabled.filter(({ date }) => date === null) : enabled;
    const keys = new Set(usual.map(({ lamp }) => keyOf(lamp)));
    if (keys.size === 1) return usual[0].lamp;
    if (keys.size > 1) which(keys);
    if (able.length === 0) fail(409, "Aucune lampe à intensité réglable ne s'est annoncée.");
    if (able.length === 1) return able[0];
    const bedside = able.filter(({ room }) => /^chambre/i.test(room?.trim() ?? ''));
    return bedside.length === 1 ? bedside[0] : which(able.map(keyOf));
}

function set(order) {
    const moment = momentFor(order);
    const { card, id } = lampFor(order.targets);
    const lamp = { card, id };
    const { replaced, isNew } = Reveil.lookOnce({ lamp, moment });
    const [date, time] = moment.split(' ');
    const what = `${tellDay(date)}, à ${tellTime(time)} : ${Lumos.nameOf(lamp)}.`;
    const notes = [
        replaced.length > 0 && `À la place de ${tellTimes(replaced)}.`,
        !Lumos.isCardOnline(card) && 'Sa carte est hors ligne en ce moment.',
        Absence.isActive() && 'Le mode absence est activé : tant qu’il dure, aucun réveil ne se lance.',
    ].filter(Boolean);
    if (!isNew && replaced.length === 0) return { done: [`Réveil déjà réglé pour ${what}`, ...notes].join(' ') };
    return { done: [`Réveil ${what}`, ...notes, 'À confirmer.'].join(' '), proposal: { action: 'set', lamp, date, time } };
}

function cancel({ day: said }) {
    const { day, times } = Reveil.lookSkip(said === null ? null : dayOf(said));
    if (day === null) return { done: 'Aucun réveil prévu.' };
    if (times.length === 0) return { done: `Aucun réveil prévu ${tellDay(day)}.` };
    return { done: `Pas de réveil ${tellDay(day)} (${tellTimes(times)}) ; les autres jours ne changent pas. À confirmer.`, proposal: { action: 'cancel', date: day } };
}

// Tout de suite : au pire, une lampe s'éteint.
function stop() {
    const times = Reveil.stop();
    if (times.length === 0) fail(409, 'Aucun réveil en cours. Pour couper le prochain, dites « pas de réveil demain ».');
    return { done: `Réveil de ${tellTimes(times)} arrêté, lampe éteinte.` };
}

// Rend { done, proposal } : la phrase à montrer, et ce que confirm() attend, si quelque chose est à confirmer.
exports.answer = (order) => ({ set, cancel, stop })[order.action](order);

// proposal : comme answer() l'a rendue, mais elle revient du navigateur ; by : { how, user }, pour le journal. Rend { done }.
exports.confirm = async function (proposal, by) {
    const { action, lamp, date, time } = proposal ?? {};
    if (!isDay(date)) fail(400, 'date : AAAA-MM-JJ');
    if (action === 'cancel') {
        const times = Reveil.skipDay(date, by);
        return { done: times.length > 0 ? `Pas de réveil ${tellDay(date)}.` : `Aucun réveil prévu ${tellDay(date)}.` };
    }
    if (action !== 'set') fail(400, "action : 'set' ou 'cancel'");
    if (!isTime(time)) fail(400, 'time : HH:MM');
    if (!Lumos.isId(lamp?.card) || !Lumos.isId(lamp?.id)) fail(400, 'lamp.card et lamp.id : 1 à 32 caractères parmi a-z, 0-9 et -');
    if (date > shiftDay(momentOf(Date.now()).slice(0, 10), FURTHEST_DAYS)) fail(400, `date : dans ${FURTHEST_DAYS} jours au plus`);
    await Reveil.setOnce({ lamp: { card: lamp.card, id: lamp.id }, moment: `${date} ${time}` }, by);
    return { done: `Réveil réglé pour ${tellDay(date)}, à ${tellTime(time)} : ${Lumos.nameOf(lamp)}.` };
};
