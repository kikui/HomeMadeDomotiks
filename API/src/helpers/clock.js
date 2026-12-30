// L'heure de la maison : le serveur, lui, peut tourner dans un autre fuseau.
const config = require('../../config');

const format = new Intl.DateTimeFormat('en-US', {
    timeZone: config.TIME_ZONE, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// « HH:MM », de 00:00 à 23:59.
exports.isTime = (time) => typeof time === 'string' && TIME.test(time);

// La minute en cours est redemandée des dizaines de fois par seconde, et ce calcul est lent : retenir les dernières.
const MAX_KNOWN = 200;
const known = new Map();

// { day: 'AAAA-MM-JJ', minute: minutes écoulées depuis minuit }
exports.houseTime = function (date = Date.now()) {
    const key = Math.floor(Number(date) / 60_000);
    let time = known.get(key);
    if (!time) {
        const part = Object.fromEntries(format.formatToParts(date).map(({ type, value }) => [type, value]));
        time = Object.freeze({ day: `${part.year}-${part.month}-${part.day}`, minute: Number(part.hour) * 60 + Number(part.minute) });
        if (known.size >= MAX_KNOWN) known.clear();
        known.set(key, time);
    }
    return time;
};

const pad = (number) => String(number).padStart(2, '0');
// « AAAA-MM-JJ HH:MM » à l'heure de la maison : deux moments se comparent comme du texte.
exports.momentOf = function (date) {
    const { day, minute } = exports.houseTime(date);
    return `${day} ${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
};

// L'instant, en ms, où il est « AAAA-MM-JJ HH:MM » à la maison. Une heure sautée au passage à l'heure d'été compte comme sans lui.
exports.dateOf = function (moment) {
    const asUtc = Date.parse(`${moment.replace(' ', 'T')}Z`);
    const offsetAt = (date) => Date.parse(`${exports.momentOf(date).replace(' ', 'T')}Z`) - date;
    // Une seconde fois : le changement d'heure a pu passer entre l'heure de Greenwich et celle de la maison.
    return asUtc - offsetAt(asUtc - offsetAt(asUtc));
};

// Les instants, en ms, où la maison atteint ce moment : un seul, sauf au changement d'heure. À l'heure d'hiver, 02:30 passe deux fois ; à l'heure
// d'été, 02:30 n'existe pas : 03:00. Retenus, comme les minutes : redemandés chaque seconde.
const HOUR_MS = 60 * 60_000;
const reached = new Map();
exports.datesOf = function (moment) {
    let dates = reached.get(moment);
    if (!dates) {
        let date = exports.dateOf(moment);
        if (exports.momentOf(date) !== moment) while (exports.momentOf(date - 60_000) > moment) date -= 60_000;
        dates = Object.freeze([date - HOUR_MS, date, date + HOUR_MS].filter((one) => one === date || exports.momentOf(one) === moment));
        if (reached.size >= MAX_KNOWN) reached.clear();
        reached.set(moment, dates);
    }
    return dates;
};

const DAY_MS = 24 * 60 * 60_000;
// Le jour de la semaine de « AAAA-MM-JJ », 1 : lundi … 7 : dimanche.
exports.weekday = (day) => new Date(day).getUTCDay() || 7;
exports.shiftDay = (day, days) => new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
// « jeudi 31 janvier »
const dayFormat = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
exports.dayText = (day) => dayFormat.format(Date.parse(day));
const DAY = /^\d{4}-\d{2}-\d{2}$/;
exports.isDay = (day) => typeof day === 'string' && DAY.test(day) && !Number.isNaN(Date.parse(day)) && exports.shiftDay(day, 0) === day;
// Une liste de jours de la semaine, au moins un, sans doublon.
exports.isDays = (days) => Array.isArray(days) && days.length > 0 && new Set(days).size === days.length
    && days.every((day) => Number.isInteger(day) && day >= 1 && day <= 7);
