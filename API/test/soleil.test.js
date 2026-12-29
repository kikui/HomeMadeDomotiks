// Le calcul du soleil et les plages horaires, sans base ; la route aussi.
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');
const jwt = require('jsonwebtoken');

const SECRET = crypto.randomBytes(32).toString('hex');
process.env.TOKEN_SECRET = SECRET;
process.env.TIME_ZONE = 'Europe/Paris';
process.env.POSITION = '48.85, 2.35';
const config = require('../config');
const Soleil = require('../src/helpers/soleil');
const app = require('../src/app');
const User = require('../src/models/user.model');

const PARIS = config.POSITION;
let server, url;
User.trust({ x: false });

before(async () => {
    mock.timers.enable({ apis: ['Date'] });
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://127.0.0.1:${server.address().port}/api/v1/soleil`;
});
after(() => {
    mock.timers.reset();
    server?.close();
});
beforeEach(() => { config.POSITION = PARIS; });

// Un autre fuseau demande un autre processus : l'heure de la maison se lit au démarrage.
function ailleurs(position, zone, jour) {
    const code = `const s = require('./src/helpers/soleil'); console.log(JSON.stringify(['sunrise', 'sunset'].map((t) => s.momentOn('${jour}', t))))`;
    return JSON.parse(execFileSync(process.execPath, ['-e', code], {
        cwd: path.join(__dirname, '..'), env: { ...process.env, NODE_TEST_CONTEXT: '', POSITION: position, TIME_ZONE: zone },
    }));
}
function proche([lever, coucher], [leverVrai, coucherVrai], quoi) {
    for (const [calcule, vrai] of [[lever, leverVrai], [coucher, coucherVrai]]) {
        const ecart = Math.abs(Date.parse(`${calcule.replace(' ', 'T')}Z`) - Date.parse(`${vrai.replace(' ', 'T')}Z`)) / 60_000;
        assert.ok(ecart <= 2, `${quoi} : ${calcule} au lieu de ${vrai}`);
    }
}

test('lever et coucher : à deux minutes près des heures publiées, été, hiver, changement d’heure', () => {
    for (const [jour, lever, coucher] of [
        ['2026-06-21', '05:47', '21:58'], ['2026-12-21', '08:41', '16:56'], ['2026-03-29', '07:34', '20:16'],
    ]) {
        proche(['sunrise', 'sunset'].map((t) => Soleil.momentOn(jour, t)), [`${jour} ${lever}`, `${jour} ${coucher}`], `Paris ${jour}`);
    }
});

test('ailleurs dans le monde : le jour reste celui de la maison, même quand le coucher passe minuit', () => {
    for (const [ville, position, zone, jour, lever, coucher] of [
        ['Sydney', '-33.87,151.21', 'Australia/Sydney', '2026-01-10', '2026-01-10 05:55', '2026-01-10 20:10'],
        ['New York', '40.71,-74.0', 'America/New_York', '2026-11-01', '2026-11-01 06:27', '2026-11-01 16:53'],
        ['Reykjavik', '64.15,-21.94', 'Atlantic/Reykjavik', '2026-06-21', '2026-06-21 02:55', '2026-06-22 00:04'],
        // À l'ouest de la ligne de date par la longitude, à l'est par l'heure : UTC+14.
        ['Kiritimati', '1.87,-157.4', 'Pacific/Kiritimati', '2026-09-02', '2026-09-02 06:25', '2026-09-02 18:34'],
    ]) proche(ailleurs(position, zone, jour), [lever, coucher], ville);
});

test('un moment : HH:MM, ou le soleil à 180 minutes près, écrit d’une seule façon', () => {
    for (const bon of ['00:00', '23:59', 'sunset', 'sunrise', 'sunset+15', 'sunrise-180']) assert.equal(Soleil.isMoment(bon), true, bon);
    for (const mauvais of ['24:00', 'sunset+0', 'sunset+015', 'sunset+181', 'sunset 15', 'Sunset', 'sunset+15 ', 'noon', '', null, ['sunset'], 5]) {
        assert.equal(Soleil.isMoment(mauvais), false, String(mauvais));
    }
    const minutes = (texte) => Date.parse(`${texte.replace(' ', 'T')}Z`) / 60_000;
    const coucher = minutes(Soleil.momentOn('2026-06-21', 'sunset'));
    assert.equal(minutes(Soleil.momentOn('2026-06-21', 'sunset+15')) - coucher, 15);
    assert.equal(minutes(Soleil.momentOn('2026-06-21', 'sunset-90')) - coucher, -90);
    assert.match(Soleil.momentOn('2026-06-21', 'sunset+180'), /^2026-06-22 00:5/);
});

// Les heures (de 0 à 23) où la plage est ouverte, à la demie, ce jour-là.
function ouvertes(jour, from, to) {
    const minuit = Date.parse(`${jour}T00:30:00Z`) - (jour.slice(5, 7) === '06' ? 2 : 1) * 3_600_000;
    return Array.from({ length: 24 }, (_, heure) => heure).filter((heure) => {
        mock.timers.setTime(minuit + heure * 3_600_000);
        return Soleil.isBetween(from, to);
    });
}
const heures = (debut, fin) => Array.from({ length: fin - debut + 1 }, (_, i) => debut + i);
const [JUIN, DECEMBRE] = ['2026-06-21', '2026-12-21'];

test('plages : heures fixes comme avant, soleil qui suit la saison', () => {
    assert.deepEqual(ouvertes(JUIN, '09:00', '12:00'), [9, 10, 11]);
    assert.deepEqual(ouvertes(JUIN, '22:00', '02:00'), [0, 1, 22, 23]);
    assert.deepEqual(ouvertes(JUIN, '08:00', '07:00'), [...heures(0, 6), ...heures(8, 23)]);
    // Lever 5:47 et coucher 21:58 en juin ; 8:41 et 16:56 en décembre.
    assert.deepEqual(ouvertes(JUIN, 'sunset', 'sunrise'), [...heures(0, 5), 22, 23]);
    assert.deepEqual(ouvertes(DECEMBRE, 'sunset', 'sunrise'), [...heures(0, 8), ...heures(17, 23)]);
    assert.deepEqual(ouvertes(JUIN, 'sunrise', 'sunset'), heures(6, 21));
    assert.deepEqual(ouvertes(DECEMBRE, 'sunset-60', '23:00'), heures(16, 22));
    assert.deepEqual(ouvertes(JUIN, 'sunset+60', '01:00'), [0, 23]);
    assert.deepEqual(ouvertes(DECEMBRE, 'sunset-30', 'sunset+60'), [16, 17]);
    assert.deepEqual(ouvertes(DECEMBRE, 'sunrise', '01:00'), [0, ...heures(9, 23)]);
});

test('plages : vides, et jamais la journée entière, quand le soleil passe de l’autre côté de l’heure', () => {
    assert.deepEqual(ouvertes(JUIN, 'sunset', '21:30'), []);
    assert.deepEqual(ouvertes(DECEMBRE, 'sunset', '21:30'), heures(17, 20));
    assert.deepEqual(ouvertes(JUIN, 'sunset', '17:35'), []);
    assert.deepEqual(ouvertes(DECEMBRE, 'sunset', '17:35'), [17]);
    assert.deepEqual(ouvertes(JUIN, '06:15', 'sunrise'), []);
    assert.deepEqual(ouvertes(DECEMBRE, '06:15', 'sunrise'), [6, 7, 8]);
    assert.deepEqual(ouvertes(DECEMBRE, 'sunrise', '08:00'), []);
    assert.deepEqual(ouvertes(JUIN, 'sunrise', '08:00'), [6, 7]);
});

test('position pas réglée : rien n’est calculé, une plage au soleil reste fermée', () => {
    config.POSITION = null;
    assert.equal(Soleil.momentOn(JUIN, 'sunset'), null);
    assert.equal(Soleil.momentOn(JUIN, '23:00'), `${JUIN} 23:00`);
    assert.deepEqual(ouvertes(JUIN, 'sunset', '23:59'), []);
    assert.deepEqual(ouvertes(JUIN, '09:00', '11:00'), [9, 10]);
});

test('GET /soleil : les heures d’aujourd’hui, jamais la position ; connexion exigée', async () => {
    mock.timers.setTime(Date.parse('2026-12-21T11:00:00Z'));
    const lire = (secret = SECRET) => fetch(url, {
        headers: { Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 1000 }, secret)}` },
    });
    const soleil = await (await lire()).json();
    assert.deepEqual(Object.keys(soleil), ['sunrise', 'sunset']);
    assert.match(soleil.sunrise, /^08:4\d$/);
    assert.match(soleil.sunset, /^16:5\d$/);
    config.POSITION = null;
    assert.deepEqual(await (await lire()).json(), { sunrise: null, sunset: null });
    assert.equal((await lire('autre')).status, 401);
    assert.equal((await fetch(url)).status, 401);
});
