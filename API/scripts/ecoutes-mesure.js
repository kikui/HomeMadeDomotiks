// Ce que les modèles ont entendu, gardé d'une mesure à l'autre (`npm run voix:mesurer`) : un changement de grammaire ne réécoute rien, il
// relit les mêmes textes en quelques secondes. Une ligne par écoute, d'après le son lui-même : redit (`--neufs`), il est réécouté.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/** `code` : l'empreinte de ce qui écoute (modèles, réglages). Changé, rien de ce qui était gardé ne vaut plus. */
exports.open = function (folder, code) {
    const file = path.join(folder, 'ecoutes.jsonl');
    const head = JSON.stringify({ code });
    const [before, ...lines] = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n') : [];
    const known = new Map();
    for (const line of before === head ? lines : []) {
        // Une ligne coupée par un arrêt : réécoutée.
        try {
            const [key, heard] = JSON.parse(line);
            known.set(key, heard);
        } catch { /* rien à garder */ }
    }
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(`${file}.partiel`, [head, ...[...known].map((entry) => JSON.stringify(entry))].map((line) => `${line}\n`).join(''));
    fs.renameSync(`${file}.partiel`, file);

    return {
        // La même oreille, qui n'écoute que ce qu'elle n'a jamais entendu. L'empreinte de la voix n'est rendue que sans texte : les ordres mesurés n'en ont pas besoin.
        wrap: (ear) => ({
            async listen(samples, { needsText = true, isSecond = false } = {}) {
                const sound = crypto.createHash('sha256').update(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)).digest('hex').slice(0, 24);
                const key = `${needsText ? isSecond ? 'encore' : 'texte' : 'voix'}:${sound}`;
                if (!known.has(key)) {
                    const { text, print } = await ear.listen(samples, { needsText, isSecond });
                    known.set(key, needsText ? { text, print: null } : { text: null, print: Array.from(print) });
                    fs.appendFileSync(file, `${JSON.stringify([key, known.get(key)])}\n`);
                }
                return known.get(key);
            },
            stop: () => ear.stop(),
        }),
    };
};
