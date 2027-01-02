// La mesure de la voix (`npm run voix:mesurer`) : choisir une partie, des sons neufs, reprendre après un arrêt. L'oreille et la synthèse
// sont simulées : aucun modèle à télécharger.
const { test, beforeEach, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mesure-'));
process.env.VOIX_MODELES = folder;
process.env.TOKEN_SECRET ||= 'inutile';
const Mesure = require('../scripts/mesurer-voix');
const Ecoutes = require('../scripts/ecoutes-mesure');
const Reprise = require('../scripts/reprise-mesure');
const { understand } = require('../src/voix/comprendre');
const { DATA, PARTS } = Mesure;

const partOf = (key) => PARTS.find((part) => part.key === key);
const soundsOf = (key, takes) => Mesure.listSynthetic(partOf(key).list, takes).map(({ file }) => path.join(DATA, file));
const waiting = () => fs.readdirSync(DATA).filter((name) => name.startsWith('en-cours-'));
// Un son très court, qui porte son numéro.
let made = 0;
const synth = { generate: () => ({ samples: Float32Array.from({ length: 1600 }, () => 0.1), sampleRate: 16000, id: ++made }) };
const makeSounds = (key, takes) => Mesure.readSynthetic(partOf(key).list, takes, async () => synth);

// Des oreilles qui entendent toujours `text`, et lâchent à la `failAt`-ième écoute.
function createEars(text, failAt = Infinity) {
    const ears = { count: 0 };
    const listen = async () => {
        if (++ears.count >= failAt) throw new Error('arrêt');
        return { text, print: Float32Array.of(1, 0) };
    };
    ears.list = [{ listen, stop() {} }];
    return ears;
}
// Ce que la mesure écrit.
async function run(args, ears) {
    const log = mock.method(console, 'log', () => {});
    try {
        await Mesure.measure(Mesure.readArgs(args), ears.list);
        return log.mock.calls.map(({ arguments: [line] }) => line).join('\n');
    } finally {
        log.mock.restore();
    }
}

beforeEach(() => fs.rmSync(DATA, { recursive: true, force: true }));
after(() => fs.rmSync(folder, { recursive: true, force: true }));

test('sans partie, tout se mesure ; avec, celles-là seulement', () => {
    assert.deepEqual(Mesure.readArgs([]), { parts: PARTS, takes: undefined, isFresh: false, isList: false });
    const { parts, takes, isFresh } = Mesure.readArgs(['pieges', 'air', '--neufs', '--fois', '2']);
    assert.deepEqual(parts.map(({ key }) => key), ['air', 'pieges']);
    assert.equal(takes, 2);
    assert.equal(isFresh, true);
});

test('une commande mal écrite est refusée, elle ne mesure pas tout', () => {
    assert.throws(() => Mesure.readArgs(['aire']), /Partie inconnue : aire\. Les parties : personnes, demo/);
    assert.throws(() => Mesure.readArgs(['air', '--neuf']), /--neuf/);
    for (const times of ['0', '-1', 'deux', '1.5', '100']) assert.throws(() => Mesure.readArgs(['air', `--fois=${times}`]), /--fois/);
    assert.throws(() => Mesure.readArgs(['qui-parle', '--neufs']), /voix de synthèse seulement/);
});

test('chaque liste de phrases a sa partie, au nom unique', () => {
    const lists = Object.entries(Mesure).filter(([name]) => /_(ORDERS|QUESTIONS)$|^(ORDERS|QUESTIONS|TRAPS)$/.test(name));
    assert.ok(lists.length > 20);
    for (const [name, list] of lists) assert.equal(PARTS.filter((part) => part.list === list).length, 1, name);
    assert.equal(new Set(PARTS.map(({ key }) => key)).size, PARTS.length);
});

test('telles qu’écrites, les phrases à comprendre sont comprises, et les pièges refusés', () => {
    const { DEMO, effect, toEffect } = Mesure;
    for (const { key, list } of PARTS.filter((part) => part.list)) {
        for (const [text, , expected = null] of list) assert.equal(effect(understand(text, DEMO)), expected && toEffect(expected), `${key} : ${text}`);
    }
});

test('la commande liste les parties, et refuse une partie inconnue', () => {
    const call = (...args) => spawnSync(process.execPath, [path.join(__dirname, '../scripts/mesurer-voix.js'), ...args], { encoding: 'utf8' });
    const list = call('--liste');
    assert.equal(list.status, 0);
    assert.match(list.stdout, /^air +L’air d’une pièce \(192 enregistrements\)$/m);
    const wrong = call('aire');
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, /Partie inconnue/);
});

test('une seule partie : ses phrases seulement, et leur résultat', async () => {
    const phrases = await makeSounds('extremes', 1);
    const ears = createEars('Où fait-il le plus chaud ?');
    const text = await run(['extremes', '--fois', '1'], ears);
    assert.equal(ears.count, phrases.length);
    assert.match(text, /La pièce la plus chaude, froide ou humide/);
    assert.match(text, /bon ordre : \d+\/48 /);
    assert.doesNotMatch(text, /Les réveils|Qui parle/);
    assert.deepEqual(waiting(), []);
});

test('un bon ordre seulement proposé est compté à part', async () => {
    await makeSounds('reveils', 1);
    const text = await run(['reveils', '--fois', '1'], createEars('Réveille-moi à sept heures.'));
    const [, juste] = text.match(/bon ordre : (\d+)\//);
    assert.ok(Number(juste) > 0, text);
    assert.match(text, new RegExp(`dont bons ordres à confirmer d'un toucher : ${juste}/`));
    // Un ordre fait tout de suite n'a pas cette ligne.
    await makeSounds('extremes', 1);
    assert.doesNotMatch(await run(['extremes', '--fois', '1'], createEars('Où fait-il le plus chaud ?')), /à confirmer d'un toucher/);
});

test('les pièges : tout ordre parti est montré', async () => {
    await makeSounds('pieges', 1);
    const count = soundsOf('pieges', 1).length;
    assert.match(await run(['pieges'], createEars('Éteins la radio.')), new RegExp(`Phrases pièges, proches d’un ordre : 0/${count} `));
    const text = await run(['pieges'], createEars('Éteins tout.'));
    assert.match(text, new RegExp(`Phrases pièges, proches d’un ordre : ${count}/${count} `));
    assert.match(text, /« Éteins la radio\. » entendu « Éteins tout\. »/);
});

test('arrêtée au milieu, la mesure reprend sans réécouter ni perdre une phrase', async () => {
    const { length } = await makeSounds('extremes', 1);
    const args = ['extremes', '--fois', '1'];
    const whole = (await run(args, createEars('Où fait-il le plus chaud ?'))).split('\n').slice(1);
    await assert.rejects(run(args, createEars('Où fait-il le plus chaud ?', 11)), /arrêt/);
    assert.equal(waiting().length, 1);
    const ears = createEars('Où fait-il le plus chaud ?');
    const text = await run(args, ears);
    const done = Number(text.match(/: (\d+) phrases déjà écoutées/)[1]);
    assert.ok(done >= 8 && done <= 10, String(done));
    assert.equal(ears.count, length - done);
    // Le même compte rendu que d'une traite.
    assert.deepEqual(text.split('\n').slice(2), whole);
    assert.deepEqual(waiting(), []);
});

test('sons neufs : les anciens s’en vont, mais pas ceux qu’une mesure arrêtée vient de fabriquer', async () => {
    await makeSounds('extremes', 1);
    const [first] = soundsOf('extremes', 1);
    const other = soundsOf('air', 1)[0];
    fs.writeFileSync(other, 'une autre partie');
    const part = partOf('extremes');
    const { prepare } = part;
    let isStopped = true;
    // La synthèse simulée, arrêtée la première fois après avoir tout dit.
    part.prepare = async (takes) => {
        assert.equal(fs.existsSync(first), !isStopped);
        await Mesure.readSynthetic(part.list, takes, async () => synth);
        if (isStopped) throw new Error('arrêt');
        return prepare(takes);
    };
    try {
        const before = made;
        await assert.rejects(run(['extremes', '--fois', '1', '--neufs'], createEars('')), /arrêt/);
        assert.equal(made, before + soundsOf('extremes', 1).length);
        isStopped = false;
        await run(['extremes', '--fois', '1', '--neufs'], createEars('Où fait-il le plus chaud ?'));
        assert.equal(made, before + soundsOf('extremes', 1).length);
        assert.equal(fs.readFileSync(other, 'utf8'), 'une autre partie');
        // Finie : la demande suivante en refait.
        isStopped = true;
        await assert.rejects(run(['extremes', '--fois', '1', '--neufs'], createEars('')), /arrêt/);
        assert.equal(made, before + 2 * soundsOf('extremes', 1).length);
    } finally {
        part.prepare = prepare;
    }
});

test('un son se garde entier ou pas du tout', async () => {
    const broken = { generate: () => { throw new Error('arrêt'); } };
    await assert.rejects(Mesure.readSynthetic(partOf('extremes').list, 1, async () => broken), /arrêt/);
    assert.ok(soundsOf('extremes', 1).every((file) => !fs.existsSync(file)));
    const phrases = await makeSounds('extremes', 1);
    assert.equal(new Set(phrases.map(({ file }) => file)).size, phrases.length);
});

test('un son raté par la synthèse, bien trop long pour sa phrase, n’est ni écouté ni compté', async () => {
    // La première prise de chaque phrase dure dix secondes, les autres une demie.
    const said = new Set();
    const mumbling = { generate({ text }) {
        const seconds = said.has(text) ? 0.5 : 10;
        said.add(text);
        return { samples: new Float32Array(seconds * 16000).fill(0.1), sampleRate: 16000 };
    } };
    const { list } = partOf('extremes');
    const all = Mesure.listSynthetic(list, 2).length;
    const log = mock.method(console, 'log', () => {});
    try {
        const phrases = await Mesure.readSynthetic(list, 2, async () => mumbling);
        assert.equal(phrases.length, all - list.length);
        assert.ok(log.mock.calls.some(({ arguments: [line] }) => line.startsWith(`Ratés par la synthèse, pas écoutés : ${list.length}/${all}`) && line.includes(`« ${list[0][0]} » × 1`)));
    } finally {
        log.mock.restore();
    }
    // Gardés sur le disque, ils sont écartés de la même façon à la mesure suivante.
    const ears = createEars('rien');
    await run(['extremes', '--fois', '2'], ears);
    assert.equal(ears.count, 2 * (all - list.length));
});

test('la reprise : une ligne coupée est oubliée, un autre code recommence', () => {
    const request = { parts: ['air'] };
    const first = Reprise.open(DATA, request, 'a');
    first.set('un', { done: 1 });
    first.set('deux', { done: null });
    const [name] = waiting();
    fs.appendFileSync(path.join(DATA, name), '["trois",{"do');
    const second = Reprise.open(DATA, request, 'a', () => assert.fail('rien à préparer de nouveau'));
    assert.equal(second.isResumed, true);
    assert.equal(second.size, 2);
    assert.equal(second.get('trois'), undefined);
    second.set('trois', { done: 3 });
    assert.deepEqual(Reprise.open(DATA, request, 'a').get('trois'), { done: 3 });
    // Une autre demande n'y touche pas.
    assert.equal(Reprise.open(DATA, { parts: ['prises'] }, 'a').isResumed, false);
    let isPrepared = false;
    const changed = Reprise.open(DATA, request, 'b', () => { isPrepared = true; });
    assert.deepEqual([changed.isResumed, changed.get('un'), isPrepared], [false, undefined, true]);
    changed.close();
    assert.equal(waiting().length, 1);
});

test('ce qui est entendu se garde : un son ne se réécoute que redit, ou par une autre oreille', async () => {
    const calls = [];
    const ear = { listen: async (samples, options) => { calls.push(options); return { text: `écoute ${calls.length}`, print: Float32Array.of(0.5, 1) }; }, stop() {} };
    const [sound, other] = [Float32Array.of(0.1, 0.2), Float32Array.of(0.1, 0.3)];
    const first = Ecoutes.open(DATA, 'a').wrap(ear);
    assert.equal((await first.listen(sound)).text, 'écoute 1');
    assert.equal((await first.listen(sound, { isSecond: true })).text, 'écoute 2');
    assert.deepEqual(await first.listen(sound, { needsText: false }), { text: null, print: [0.5, 1] });
    assert.equal((await first.listen(other)).text, 'écoute 4');
    fs.appendFileSync(path.join(DATA, 'ecoutes.jsonl'), '["texte:');
    // Une autre mesure, le même son : rien n'est réécouté.
    const second = Ecoutes.open(DATA, 'a').wrap(ear);
    assert.equal((await second.listen(Float32Array.from(sound))).text, 'écoute 1');
    assert.equal((await second.listen(sound, { isSecond: true })).text, 'écoute 2');
    assert.deepEqual((await second.listen(sound, { needsText: false })).print, [0.5, 1]);
    assert.equal(calls.length, 4);
    // D'autres modèles ou d'autres réglages : tout se réécoute.
    assert.equal((await Ecoutes.open(DATA, 'b').wrap(ear).listen(sound)).text, 'écoute 5');
});

test('l’empreinte du code suit chaque fichier', () => {
    const code = path.join(DATA, 'code');
    fs.mkdirSync(path.join(code, 'sous'), { recursive: true });
    fs.writeFileSync(path.join(code, 'sous', 'a.js'), '1');
    const before = Reprise.codeOf([code]);
    assert.equal(Reprise.codeOf([code]), before);
    fs.writeFileSync(path.join(code, 'sous', 'a.js'), '2');
    assert.notEqual(Reprise.codeOf([code]), before);
});
