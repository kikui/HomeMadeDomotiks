// Une maison jetable pour un essai : l'API de démo et le back-office construit, à la même adresse, comme en vrai. Lancée par essai.js
// (fork), qui reçoit { url } et envoie { heard: { text, voice } }, ce que l'oreille simulée entendra et de quelle voix, ou { walk: 'salon' } :
// quelqu'un y entre, ou en sort ; { feel: { sensor, measures } } : il y fait chaud, ou humide ; { plugged: false } : la carte est débranchée, puis rebranchée (true) ; { stuck: 'brosse coincée' } : le robot se
// bloque, puis est dégagé (null) ; { mute: true } : la serrure se tait, puis répond (false).
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const SITE = path.join(__dirname, '../BO/dist/BO/browser');
const TYPES = {
    '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml',
    '.webmanifest': 'application/manifest+json',
};
// Deux voix sans ressemblance. Les vrais modèles (100 Mo) se mesurent à part : API/scripts/mesurer-voix.js.
const VOICES = { admin: [1, 0, 0], inconnu: [0, 1, 0] };

// Il est toujours 14 h et quelques dans cette maison : personne au salon ni soirée simulée, donc aucune lampe qui s'allume seule.
const offset = 14 - new Date().getUTCHours();
// « Etc/GMT-2 » est à l'est, deux heures en avance.
const zone = offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
// Sur l'équateur, au méridien de ce fuseau : le soleil s'y lève vers 6 h et s'y couche vers 18 h.
const POSITION = `0,${((offset * 15 + 540) % 360) - 180}`;
Object.assign(process.env, { TZ: zone, TIME_ZONE: zone, POSITION, PORT: '0', HOST: '127.0.0.1' });
// Tout le reste vient de la démo : jamais une vraie base ni une vraie clé.
for (const name of ['MAISON_CONNEXION_AUTO', 'ROBOT', 'TOKEN_SECRET', 'CARD_KEY']) delete process.env[name];

let heard = { text: '', voice: 'admin' };
let card;
let robot;
let isMute = false;
process.on('message', (message) => {
    if (message.heard) heard = message.heard;
    if (message.walk) card.walk(message.walk);
    if (message.feel) card.feel(message.feel.sensor, message.feel.measures);
    if (message.plugged === false) card.stop();
    if (message.plugged === true) card.start();
    if (message.stuck) robot.block(message.stuck);
    if (message.stuck === null) robot.release();
    if (message.mute !== undefined) isMute = message.mute;
    process.send({ isReady: true });
});
// L'essai a été coupé net : SIGTERM arrête aussi la base (demo.js).
process.on('disconnect', () => process.kill(process.pid, 'SIGTERM'));

function site(req, res) {
    const { pathname } = new URL(req.url, 'http://localhost');
    const file = path.join(SITE, path.normalize(decodeURIComponent(pathname)));
    // Une page de l'application, pas un fichier : index.html, comme le serveur qui publie le back-office.
    const found = file.startsWith(SITE + path.sep) && fs.statSync(file, { throwIfNoEntry: false })?.isFile();
    const served = found ? file : path.join(SITE, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(served)] ?? 'application/octet-stream' });
    fs.createReadStream(served).pipe(res);
}

async function main() {
    if (!fs.existsSync(path.join(SITE, 'index.html'))) throw new Error('Back-office pas construit : lancer « npm test », pas « npm run essais ».');
    card = await require('../API/scripts/demo').main();
    // Après la démo : c'est elle qui donne à l'API sa base et ses clés.
    const app = require('../API/src/app');
    require('../API/src/models/voix.model').use({
        isInstalled: () => true,
        wake: () => {},
        listen: async () => ({ text: heard.text, print: VOICES[heard.voice] }),
    });
    // Comme ceux de la démo, mais on peut les empêcher de marcher.
    const { SimulatedRobot } = require('../API/src/robots/simule');
    const { SimulatedLock } = require('../API/src/serrures/simule');
    robot = new SimulatedRobot({ minuteMs: 1000 });
    require('../API/src/models/robot.model').use(robot);
    const lock = new SimulatedLock();
    const unlessMute = (method) => () => {
        if (isMute) throw new Error('serrure muette, voulu par l’essai');
        return lock[method]();
    };
    require('../API/src/models/porte.model').use({
        name: lock.name, isSimulated: true, read: unlessMute('read'), lock: unlessMute('lock'), unlock: unlessMute('unlock'),
    });
    const server = http.createServer((req, res) => (req.url.startsWith('/api/') ? app : site)(req, res));
    // localhost et pas 127.0.0.1 : le navigateur y permet le micro et la clé du téléphone sans HTTPS.
    server.listen(0, 'localhost', () => process.send({ url: `http://localhost:${server.address().port}` }));
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
