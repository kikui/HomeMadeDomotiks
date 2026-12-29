// Télécharge les modèles libres de la commande vocale (100 Mo environ), une seule fois, et vérifie leur empreinte.
//   npm run voix:installer        dans API/modeles, ou dans le dossier VOIX_MODELES
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

// config.js l'exige ; rien n'est signé ici.
process.env.TOKEN_SECRET ||= 'inutile';
const { FILES, pathOf } = require('../src/voix/modeles');

const digest = (data) => crypto.createHash('sha256').update(data).digest('hex');

async function install(key) {
    const { name, url, sha256 } = FILES[key];
    const target = pathOf(key);
    const present = await fs.readFile(target).catch(() => null);
    if (present && digest(present) === sha256) return console.log(`${name} : déjà là`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${name} : ${res.status} (${url})`);
    const data = Buffer.from(await res.arrayBuffer());
    if (digest(data) !== sha256) throw new Error(`${name} : le fichier reçu n'est pas celui attendu, rien n'est gardé`);
    await fs.mkdir(path.dirname(target), { recursive: true });
    // Renommé une fois entier : un arrêt en cours de route ne laisse pas un modèle coupé.
    await fs.writeFile(`${target}.partiel`, data);
    await fs.rename(`${target}.partiel`, target);
    console.log(`${name} : ${(data.length / 1e6).toFixed(1)} Mo`);
}

Promise.all(Object.keys(FILES).map(install)).then(
    () => console.log('Commande vocale installée.'),
    (err) => {
        console.error(err.message);
        process.exitCode = 1;
    },
);
