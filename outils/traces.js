// Ce qu'un test a exécuté de l'API, d'après les relevés que Node laisse dans NODE_V8_COVERAGE à la fin de chaque processus.
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');

const ROOT = path.join(__dirname, '..');

// Ajoute à `seen` ({ 'API/src/app.js': Set des débuts de fonctions appelées }) les relevés de ce dossier, puis les efface : plusieurs Mo chacun.
function collect(folder, seen) {
    if (!fs.existsSync(folder)) return seen;
    for (const name of fs.readdirSync(folder)) {
        if (!name.startsWith('coverage-')) continue;
        const report = path.join(folder, name);
        for (const { url, functions } of JSON.parse(fs.readFileSync(report, 'utf8')).result) {
            if (!url.startsWith('file:')) continue;
            const file = path.relative(ROOT, fileURLToPath(url)).split(path.sep).join('/');
            if (file.startsWith('..') || file.includes('node_modules/')) continue;
            const called = seen[file] ??= new Set();
            // La première est le fichier lui-même.
            for (const { ranges: [range] } of functions.slice(1)) if (range.count > 0) called.add(range.startOffset);
        }
        fs.rmSync(report);
    }
    return seen;
}

module.exports = { ROOT, collect };
