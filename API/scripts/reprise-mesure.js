// La reprise de `npm run voix:mesurer` : ce qui est déjà écouté s'écrit au fur et à mesure, une ligne par phrase. Un arrêt au milieu ne
// perd donc que la phrase en cours. Un fichier par demande (parties, nombre de fois, sons neufs), effacé quand la mesure est finie.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const digest = (data) => crypto.createHash('sha256').update(data).digest('hex');

// L'empreinte du code qui écoute et comprend : s'il a changé, ce qu'il avait entendu avant ne vaut plus.
exports.codeOf = function (paths) {
    const files = paths.flatMap((entry) => fs.statSync(entry).isDirectory()
        ? fs.readdirSync(entry, { recursive: true }).sort().map((name) => path.join(entry, name)).filter((file) => fs.statSync(file).isFile())
        : [entry]);
    return digest(files.map((file) => digest(fs.readFileSync(file))).join());
};

/**
 * Ouvre la mesure `request` (tout ce qui se demande, en JSON) dans `folder`. `code` : l'empreinte ci-dessus.
 * `isResumed` : la même demande, avec le même code, s'était arrêtée avant la fin. Sinon `prepare()` est appelé d'abord (effacer
 * les anciens sons) : arrêté pendant qu'il travaille, il est refait en entier la fois suivante.
 */
exports.open = function (folder, request, code, prepare = () => {}) {
    const file = path.join(folder, `en-cours-${digest(JSON.stringify(request)).slice(0, 12)}.jsonl`);
    const [head, ...lines] = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n') : [];
    const known = new Map();
    const isResumed = head === JSON.stringify({ code });
    if (isResumed) {
        for (const line of lines) {
            // Une dernière ligne coupée par l'arrêt : sa phrase est réécoutée.
            try {
                const [key, result] = JSON.parse(line);
                known.set(key, result);
            } catch { /* rien à garder */ }
        }
    } else {
        fs.rmSync(file, { force: true });
        prepare();
    }
    fs.mkdirSync(folder, { recursive: true });
    // Réécrit d'un coup, sans la ligne coupée : la suivante s'y collerait.
    fs.writeFileSync(`${file}.partiel`, [JSON.stringify({ code }), ...[...known].map((entry) => JSON.stringify(entry))].map((line) => `${line}\n`).join(''));
    fs.renameSync(`${file}.partiel`, file);
    return {
        isResumed,
        size: known.size,
        get: (key) => known.get(key),
        set(key, result) {
            known.set(key, result);
            fs.appendFileSync(file, `${JSON.stringify([key, result])}\n`);
        },
        close: () => fs.rmSync(file, { force: true }),
    };
};
