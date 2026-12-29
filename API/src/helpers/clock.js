// L'heure de la maison : le serveur, lui, peut tourner dans un autre fuseau.
const config = require('../../config');

const format = new Intl.DateTimeFormat('en-US', {
    timeZone: config.TIME_ZONE, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// « HH:MM », de 00:00 à 23:59.
exports.isTime = (time) => typeof time === 'string' && TIME.test(time);

// { day: 'AAAA-MM-JJ', minute: minutes écoulées depuis minuit }
exports.houseTime = function (date = Date.now()) {
    const part = Object.fromEntries(format.formatToParts(date).map(({ type, value }) => [type, value]));
    return { day: `${part.year}-${part.month}-${part.day}`, minute: Number(part.hour) * 60 + Number(part.minute) };
};

const pad = (number) => String(number).padStart(2, '0');
// « AAAA-MM-JJ HH:MM » à l'heure de la maison : deux moments se comparent comme du texte.
exports.momentOf = function (date) {
    const { day, minute } = exports.houseTime(date);
    return `${day} ${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
};
