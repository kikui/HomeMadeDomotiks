// Le lever et le coucher du soleil, calculés d'après la position de la maison (POSITION), sans Internet.
// Un moment du jour s'écrit « HH:MM », ou d'après le soleil : « sunset », « sunset+15 », « sunrise-30 » (minutes).
const config = require('../../config');
const { houseTime, isTime, momentOf } = require('./clock');
const fail = require('./fail');

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const DAY_MINUTES = 24 * 60;
const MAX_OFFSET = 180;
// Midi UTC, le 1er janvier 2000 : le début du compte des astronomes.
const J2000_MS = Date.UTC(2000, 0, 1, 12);
// Le soleil se lève quand son bord touche l'horizon, relevé par l'air : son centre est encore dessous.
const HORIZON = -0.833;
const TILT = 23.4397;
const SOLAR = /^(sunrise|sunset)(?:([+-][1-9]\d{0,2}))?$/;

const rad = (degrees) => degrees * Math.PI / 180;
const sin = (degrees) => Math.sin(rad(degrees));
const cos = (degrees) => Math.cos(rad(degrees));
const modulo = (minutes) => ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;

// { noon, sunrise, sunset } en ms, pour le jour de la maison « AAAA-MM-JJ ». À deux minutes près entre 65° sud et 65° nord :
// au-delà, il y a des jours sans lever ni coucher, et config.js refuse la position.
function sunOf(day, { latitude, longitude }) {
    // Midi à la maison, sur l'horloge : le midi du soleil le plus proche est celui de ce jour-là.
    const utcNoon = Date.parse(`${day}T12:00:00Z`);
    const clock = houseTime(utcNoon);
    const clockNoon = 2 * utcNoon - (Date.parse(`${clock.day}T00:00:00Z`) + clock.minute * MINUTE_MS);
    const sinceJ2000 = Math.round((clockNoon - J2000_MS) / DAY_MS + longitude / 360) - longitude / 360;

    const anomaly = 357.5291 + 0.98560028 * sinceJ2000;
    const center = 1.9148 * sin(anomaly) + 0.02 * sin(2 * anomaly) + 0.0003 * sin(3 * anomaly);
    const ecliptic = anomaly + center + 282.9372;
    const noon = J2000_MS + (sinceJ2000 + 0.0053 * sin(anomaly) - 0.0069 * sin(2 * ecliptic)) * DAY_MS;
    const sinTilt = sin(ecliptic) * sin(TILT);
    const cosTilt = Math.sqrt(1 - sinTilt ** 2);
    const half = Math.acos((sin(HORIZON) - sin(latitude) * sinTilt) / (cos(latitude) * cosTilt)) / (2 * Math.PI) * DAY_MS;
    return { noon, sunrise: noon - half, sunset: noon + half };
}

// Les horaires demandent chaque seconde les mêmes deux ou trois jours.
let known = { position: null, days: new Map() };
function sun(day) {
    if (known.position !== config.POSITION || known.days.size > 10) known = { position: config.POSITION, days: new Map() };
    if (!known.days.has(day)) known.days.set(day, sunOf(day, config.POSITION));
    return known.days.get(day);
}

function parse(time) {
    const [, event, offset = '0'] = SOLAR.exec(time) ?? [];
    return event && { event, offset: Number(offset) };
}

exports.isSolar = (time) => typeof time === 'string' && SOLAR.test(time);
exports.isMoment = (time) => isTime(time) || (exports.isSolar(time) && Math.abs(parse(time).offset) <= MAX_OFFSET);
exports.isPositionSet = () => config.POSITION !== null;

const NAMES = { sunrise: 'lever du soleil', sunset: 'coucher du soleil' };
// « 23:00 », « coucher du soleil », « 15 min après le coucher du soleil ».
exports.textOf = function (time) {
    const solar = parse(time);
    if (!solar) return time;
    const { event, offset } = solar;
    return offset === 0 ? NAMES[event] : `${Math.abs(offset)} min ${offset > 0 ? 'après' : 'avant'} le ${NAMES[event]}`;
};

// Refuser d'enregistrer ce qui ne partirait jamais.
exports.requirePosition = function (...times) {
    if (!exports.isPositionSet() && times.some(exports.isSolar)) {
        fail(409, "La position de la maison n'est pas réglée sur le serveur (POSITION) : impossible de suivre le soleil");
    }
};

// Le moment prévu ce jour-là, « AAAA-MM-JJ HH:MM » : parfois la veille ou le lendemain (« 3 h après le coucher »).
// null : il suit le soleil, et la position n'est pas réglée.
exports.momentOn = function (day, time) {
    const solar = parse(time);
    if (!solar) return `${day} ${time}`;
    return exports.isPositionSet() ? momentOf(sun(day)[solar.event] + solar.offset * MINUTE_MS) : null;
};

// Aujourd'hui, à l'heure de la maison ; null tous les deux : position pas réglée.
exports.today = function () {
    const { day } = houseTime();
    const [sunrise, sunset] = ['sunrise', 'sunset'].map((time) => exports.momentOn(day, time)?.slice(11) ?? null);
    return { sunrise, sunset };
};

// Où tombe ce moment : usual, un jour d'équinoxe (en minutes depuis minuit) ; shift, l'écart d'aujourd'hui.
function place(time, day) {
    const solar = parse(time);
    if (!solar) return { usual: Number(time.slice(0, 2)) * 60 + Number(time.slice(3)), shift: 0 };
    const { [solar.event]: at, noon } = sun(day);
    const [noonMinute, minute] = [noon, at].map((date) => houseTime(date).minute);
    const side = solar.event === 'sunset' ? 1 : -1;
    // Du midi du soleil à son coucher : 6 h à l'équinoxe, 8 en juin, 4 en décembre (à Paris).
    const half = modulo(side * (minute - noonMinute));
    return { event: solar.event, usual: noonMinute + side * 360 + solar.offset, shift: side * (half - 360) };
}

// Est-ce l'heure, de from à to ? 18:00 → 08:00 passe minuit. Avec le soleil, une plage peut être vide certains jours :
// « du coucher à 22:00 », un soir de juin où il se couche à 22:20, ne doit pas devenir « toute la journée ».
exports.isBetween = function (from, to) {
    if ([from, to].some(exports.isSolar) && !exports.isPositionSet()) return false;
    const { day, minute } = houseTime();
    const [start, end] = [from, to].map((time) => place(time, day));
    let length = modulo(end.usual - start.usual);
    // Presque un tour entier un jour d'équinoxe : la fin est juste avant le début, et ne passe après que selon la saison.
    if (start.event !== end.event && length > DAY_MINUTES - MAX_OFFSET) length -= DAY_MINUTES;
    return modulo(minute - start.usual - start.shift) < length + end.shift - start.shift;
};
