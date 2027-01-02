// Lance les tests que les changements touchent, tous s'ils touchent du code commun. Fonctionnement et limites : docs/tests.md.
//   node outils/tester.js [api] [bo] [e2e] [--tout] [--liste] [--workers=2]
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { installBrowsers, installPackages, run } = require('./installer');
const { available, dependencies, describe, examine, remember, testsOf } = require('./touches');
const { ROOT, collect } = require('./traces');

const PARTS = ['api', 'bo', 'e2e'];
const BACK_TESTS = 'BO (tests unitaires)';
const args = process.argv.slice(2);
const unknown = args.filter((arg) => !PARTS.includes(arg) && !['--tout', '--liste'].includes(arg) && !/^--workers=\d+$/.test(arg));
if (unknown.length > 0) {
    console.error(`Inconnu : ${unknown.join(' ')}. Usage : node outils/tester.js [api] [bo] [e2e] [--tout] [--liste] [--workers=2]`);
    process.exit(64);
}
const isAll = args.includes('--tout');
const asked = PARTS.filter((part) => args.includes(part));
const wants = (part) => asked.length === 0 || asked.includes(part);

const MEMORY = process.env.MAISON_TESTS || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'maison-tests');
const TRACES = fs.mkdtempSync(path.join(os.tmpdir(), 'maison-traces-'));
process.on('exit', () => fs.rmSync(TRACES, { recursive: true, force: true }));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1));

const seconds = (ms) => `${Math.round(ms / 1000)} s`;
// Ce que l'analyse n'a pas su lire (une faute de frappe, un import perdu) : aucun tri, tout est lancé, rien n'est retenu.
function describeOrNothing() {
    try {
        return describe();
    } catch (err) {
        console.log(`Tri impossible, tout est lancé : ${err.message}`);
        return null;
    }
}

function choose(name, tests, lines) {
    const examined = examine(tests, lines ?? new Set(), MEMORY);
    const chosen = examined.filter(({ why }) => isAll || !lines || why.length > 0);
    console.log(`${name} : ${chosen.length} sur ${examined.length}`);
    for (const { test, ms, why } of chosen) {
        const reason = why.length === 0 ? '--tout' : `${why.slice(0, 3).join(', ')}${why.length > 3 ? ` et ${why.length - 3} autres` : ''}`;
        console.log(`  ${path.posix.basename(test)} (${seconds(ms)}) ← ${reason}`);
    }
    return chosen.map(({ test }) => test);
}

// Retient les réussites, sauf si le code a changé pendant les tests : on ne saurait pas lequel a réussi.
function keep(state, successes) {
    if (!state || successes.length === 0) return;
    const now = available(describe());
    const before = available(state);
    if (now.size !== before.size || [...before].some((line) => !now.has(line))) {
        console.log('Code changé pendant les tests : réussites non retenues.');
        return;
    }
    for (const { test, lines, ms } of successes) if (lines) remember(MEMORY, test, lines, ms);
}

function runFile(test) {
    const folder = path.join(TRACES, path.basename(test));
    const start = Date.now();
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [path.join(ROOT, test)], { cwd: path.join(ROOT, 'API'), env: { ...process.env, NODE_V8_COVERAGE: folder } });
        let output = '';
        for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { output += part; });
        child.on('close', (code) => resolve({ test, ms: Date.now() - start, isGood: code === 0, output, seen: collect(folder, {}) }));
    });
}

async function testApi(state, tests) {
    const waiting = [...tests];
    const results = [];
    const work = async () => {
        for (let test = waiting.shift(); test; test = waiting.shift()) {
            const result = await runFile(test);
            results.push(result);
            console.log(`${result.isGood ? '✔' : '✖'} ${test} (${seconds(result.ms)})`);
            if (!result.isGood) console.log(result.output);
        }
    };
    await Promise.all(Array.from({ length: Math.min(4, os.availableParallelism()) }, work));
    keep(state, results.filter(({ isGood }) => isGood).map(({ test, ms, seen }) => ({ test, ms, lines: state && dependencies(state, 'api', test, { seen }) })));
    return results.every(({ isGood }) => isGood);
}

function testBack(state) {
    installPackages('BO');
    const start = Date.now();
    if (run('BO', ['npm', 'test'], { mayFail: true }) !== 0) return false;
    keep(state, [{ test: BACK_TESTS, ms: Date.now() - start, lines: [`back ${state?.back}`, `commun-bo ${state?.shared.bo}`] }]);
    return true;
}

// Reconstruit seulement si le back-office a changé depuis la dernière construction. La marque est dans le dossier que `ng build` vide :
// construit autrement (à la main, par `npm test` dans E2E/), il n'en a plus, et on reconstruit.
function build(state) {
    const mark = path.join(ROOT, 'BO/dist/BO/empreinte');
    const wanted = state && `${state.back} ${state.shared.bo}`;
    if (wanted && fs.existsSync(mark) && fs.readFileSync(mark, 'utf8') === wanted) return;
    fs.rmSync(mark, { force: true });
    installPackages('BO');
    run('BO', ['npm', 'run', 'build']);
    if (wanted) fs.writeFileSync(mark, wanted);
}

function testBrowser(state, tests) {
    installPackages('E2E');
    installBrowsers(['chromium']);
    build(state);
    const report = path.join(TRACES, 'rapport.json');
    const files = tests.map((test) => test.replace('E2E/', ''));
    const workers = args.filter((arg) => arg.startsWith('--workers='));
    const status = run('E2E', ['npx', 'playwright', 'test', ...files, '--reporter=list,json', ...workers], {
        mayFail: true, env: { NAVIGATEUR: 'chromium', MAISON_TRACES: TRACES, PLAYWRIGHT_JSON_OUTPUT_NAME: report },
    });
    const suites = fs.existsSync(report) ? JSON.parse(fs.readFileSync(report, 'utf8')).suites : [];
    const successes = suites.map((suite) => {
        const results = [];
        const visit = ({ specs = [], suites: inner = [] }) => {
            results.push(...specs.flatMap((spec) => spec.tests));
            inner.forEach(visit);
        };
        visit(suite);
        const test = `E2E/essais/${path.basename(suite.file)}`;
        // « skipped » aussi est prévu : test.skip. Un essai réussi au second coup ne l'est pas.
        const isGood = results.length > 0 && results.every(({ status: end }) => end === 'expected' || end === 'skipped');
        if (!isGood) return null;
        const ms = results.flatMap((one) => one.results).reduce((sum, { duration }) => sum + duration, 0) / 4;
        return { test, ms, lines: state && dependencies(state, 'e2e', test, readTraces(path.join(TRACES, path.basename(test)))) };
    });
    keep(state, successes.filter(Boolean));
    return status === 0;
}

// Ce que chaque maison de ce fichier d'essais a laissé (E2E/essai.js).
function readTraces(folder) {
    const seen = {};
    const visited = new Set();
    for (const name of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
        const trace = JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));
        for (const [file, called] of Object.entries(trace.seen ?? {})) for (const at of called) (seen[file] ??= new Set()).add(at);
        for (const file of Object.keys(trace.seen ?? {})) seen[file] ??= new Set();
        trace.visited?.forEach((page) => visited.add(page));
    }
    return { seen, visited: [...visited] };
}

async function main() {
    // acorn, qui lit le code, vient avec les paquets de l'API.
    installPackages('API');
    const state = describeOrNothing();
    const lines = state && available(state);
    const names = (mode, folder) => (state ? testsOf(state, mode) : fs.readdirSync(path.join(ROOT, folder))
        .filter((name) => /\.(test|spec)\.js$/.test(name)).map((name) => `${folder}/${name}`));
    const api = wants('api') ? choose('API', names('api', 'API/test'), lines) : [];
    const back = wants('bo') ? choose('Back-office', [BACK_TESTS], lines) : [];
    const browser = wants('e2e') ? choose('Navigateur', names('e2e', 'E2E/essais'), lines) : [];
    if (args.includes('--liste')) return true;

    const results = [];
    for (const [name, tests, go] of [['API', api, testApi], ['Back-office', back, testBack], ['Navigateur', browser, testBrowser]]) {
        if (tests.length === 0) continue;
        const start = Date.now();
        results.push(await go(state, tests));
        console.log(`${name} : ${seconds(Date.now() - start)}`);
    }
    const isGood = results.every(Boolean);
    if (results.length === 0) console.log('Rien à relancer : tout a déjà réussi avec ce code.');
    else console.log(isGood ? 'Tout ce qui est touché passe.' : 'Des tests échouent.');
    return isGood;
}

main().then((isGood) => process.exit(isGood ? 0 : 1), (err) => {
    console.error(err);
    process.exit(1);
});
