// Le tri de outils/tester.js : quel changement relance quel test. Sur de faux fichiers, sans rien lancer.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { split } = require('../../outils/morceaux');

const MODELE = `
const mongoose = require('mongoose');
const { list } = require('./mots');
const fail = require('./fail');

const MOTS = list('allume éteins');
const MAX = 3;
const schema = new mongoose.Schema({ name: String });

// Une aide.
function aide(x) { return x + MAX; }
const autre = (x) => MOTS.has(x);

exports.run = function () { return aide(1); };
exports.stop = () => autre('a');
exports.LIMITE = 12;
`;

// Ce qui change entre les deux : « reste » (tout test qui charge le fichier), les noms donnés aux autres fichiers, et les fonctions dont
// l'ancienne version n'existe plus.
function compare(apres, avant = MODELE) {
    const a = split(avant);
    const b = split(apres);
    const restantes = new Set(b.functions.map(({ hash }) => hash));
    return {
        reste: a.rest.hash !== b.rest.hash,
        noms: Object.keys(a.exported).filter((nom) => a.exported[nom].hash !== b.exported[nom]?.hash),
        fonctions: a.functions.flatMap(({ hash }, i) => (restantes.has(hash) ? [] : [i])),
    };
}
const remplacer = (de, par) => {
    assert.ok(MODELE.includes(de), de);
    return MODELE.replace(de, par);
};
const [AIDE, AUTRE, RUN, STOP] = [0, 1, 2, 3];

test('un commentaire, un retour à la ligne de trop : rien à relancer', () => {
    assert.deepEqual(compare(remplacer('// Une aide.\n', '// Une autre phrase.\n\n\n')), { reste: false, noms: [], fonctions: [] });
});

test('une fonction changée ne touche que ceux qui l’appellent', () => {
    assert.deepEqual(compare(remplacer('aide(1)', 'aide(2)')), { reste: false, noms: [], fonctions: [RUN] });
    assert.deepEqual(compare(remplacer('x + MAX', 'x - MAX')), { reste: false, noms: [], fonctions: [AIDE] });
});

test('une constante ne touche que les fonctions qui la nomment, de proche en proche', () => {
    assert.deepEqual(compare(remplacer('MAX = 3', 'MAX = 4')), { reste: false, noms: [], fonctions: [AIDE] });
    assert.deepEqual(compare(remplacer('allume éteins', 'allume')), { reste: false, noms: [], fonctions: [AUTRE] });
    assert.deepEqual(compare(remplacer('MAX = 3', 'MAX = BASE + 1;\nconst BASE = 2')), { reste: false, noms: [], fonctions: [AIDE] });
});

test('une fonction, une constante ou un import de plus : rien à relancer', () => {
    assert.deepEqual(compare(`${MODELE}\nconst fs = require('node:fs');\nconst NEUF = 1;\nexports.neuve = () => fs.statSync(NEUF);`), { reste: false, noms: [], fonctions: [] });
});

test('un import qui change de cible touche ceux qui s’en servent', () => {
    const apres = MODELE.replace('aide(1)', 'fail(1)');
    assert.deepEqual(compare(apres.replace("'./fail'", "'./echec'"), apres), { reste: false, noms: [], fonctions: [RUN] });
});

test('un schéma ou une ligne exécutée au chargement : tous ceux qui chargent le fichier', () => {
    for (const apres of [
        remplacer('name: String', 'name: Number'), `${MODELE}\nschema.index({ name: 1 });`, `${MODELE}\nexports.run = () => 2;`,
    ]) assert.equal(compare(apres).reste, true, apres);
});

test('une valeur donnée aux autres fichiers : ceux qui emploient son nom, quelle que soit la façon de la donner', () => {
    assert.deepEqual(compare(remplacer('LIMITE = 12', 'LIMITE = 13')), { reste: false, noms: ['LIMITE'], fonctions: [] });
    for (const forme of ['const C = exports.C = 3;', 'const C = 3;\nmodule.exports = { a, C };', 'const C = 3;\nObject.assign(exports, { a, C });', 'const B = 3;\nexports.C = [B];']) {
        const avant = `const a = () => 1;\nconst b = () => 2;\n${forme}`;
        assert.deepEqual(compare(avant.replace('= 3', '= 4'), avant).noms, ['C'], forme);
        assert.deepEqual(compare(avant.replace('{ a,', '{ a, b,'), avant), { reste: false, noms: [], fonctions: [] }, forme);
    }
    const avant = 'const a = () => 1;\nconst b = () => 2;\nmodule.exports = { a };';
    assert.deepEqual(compare(avant.replace('{ a }', '{ a: b }'), avant).noms, ['a']);
    assert.deepEqual(split('const { MAX: BORNE } = require("./x");\nconst double = BORNE * 2;\nexports.f = () => double;').functions[0].names.includes('MAX'), true);
});

test('une méthode de classe : la sienne seulement ; une de plus, tous ceux qui chargent ou nomment la classe', () => {
    const avant = "const { X } = require('paquet');\nclass A extends X {\n  #n = 1;\n  lire() { return this.#n; }\n  get plein() { return 1; }\n}\nexports.faire = () => new A();";
    assert.deepEqual(compare(avant.replace('return this.#n', 'return this.#n + 1'), avant), { reste: false, noms: [], fonctions: [0] });
    assert.equal(compare(avant.replace('#n = 1', '#n = 2'), avant).reste, true);
    assert.equal(compare(avant.replace('get plein', 'toJSON() {}\n  get plein'), avant).reste, true);
});

test('les fonctions commencent là où V8 les compte, pour les retrouver dans ses relevés', () => {
    const source = 'class A { async lire(x) { return x; } }\nconst o = { dire() { return 1; } };\nexports.x = async (y) => y;';
    assert.deepEqual(split(source).functions.map(({ from, end }) => source.slice(from, end)), ['async lire(x) { return x; }', 'dire() { return 1; }', 'async (y) => y']);
});

test('un fichier que Node ne saurait pas lire lève une erreur : tout sera lancé', () => {
    assert.throws(() => split('exports.a = () => {'));
});
