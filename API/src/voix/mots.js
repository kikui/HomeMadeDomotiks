// Les mots d'une phrase entendue, ramenés à une seule écriture.

// Sans accents, ponctuation ni lettres doublées : « Alllume » et « allume » s'écrivent pareil.
const simplify = (word) => word.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe').replace(/([a-z])\1+/g, '$1');
// Les mots tels qu'entendus, pour les montrer ; wordsOf : les mêmes, un pour un, simplifiés.
const rawWordsOf = (text) => text.toLowerCase().replace(/%/g, ' pour cent ').match(/[\p{L}\p{M}\d]+/gu) ?? [];
const wordsOf = (text) => rawWordsOf(text).map(simplify);
const list = (text) => new Set(wordsOf(text));

// Une pièce de la maison, reconnue à ses mots exacts, au pluriel près : « éteins le ballon » ne doit pas éteindre le salon.
const roomKey = (words) => words.map((word) => word.replace(/(.{3})[sx]$/, '$1')).join('');

// Le nombre de lettres à changer pour passer d'un mot à l'autre.
function distance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++) {
            next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
        }
        row = next;
    }
    return row[b.length];
}

const quote = (words) => `« ${words.join(' ')} »`;

module.exports = { rawWordsOf, wordsOf, list, roomKey, distance, quote };
