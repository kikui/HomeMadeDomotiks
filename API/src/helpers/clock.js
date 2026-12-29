// L'heure de la maison : le serveur, lui, peut tourner dans un autre fuseau.
const config = require('../../config');

const format = new Intl.DateTimeFormat('en-US', {
    timeZone: config.TIME_ZONE, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

// { day: 'AAAA-MM-JJ', minute: minutes écoulées depuis minuit }
exports.houseTime = function (date = Date.now()) {
    const part = Object.fromEntries(format.formatToParts(date).map(({ type, value }) => [type, value]));
    return { day: `${part.year}-${part.month}-${part.day}`, minute: Number(part.hour) * 60 + Number(part.minute) };
};
