// Dit quels tests relancer : ceux qui n'ont pas déjà réussi avec exactement le même code. Fonctionnement et limites : docs/tests.md.
const fs = require('node:fs');
const path = require('node:path');
const { hash, split } = require('./morceaux');
const { ROOT } = require('./traces');

// Par test, les derniers états du dépôt où il a réussi : plusieurs branches s'en servent à la fois.
const KEPT = 12;
// Supposée, pour un test jamais mesuré.
const UNKNOWN_MS = 20_000;
const MODES = { api: 'API/test', e2e: 'E2E/essais' };
// Un changement ici relance tout. Les paquets installés, et cet outil.
const SHARED = {
    api: ['API/package.json', 'API/package-lock.json'],
    bo: ['BO/package.json', 'BO/package-lock.json'],
    e2e: ['API/package.json', 'API/package-lock.json', 'BO/package.json', 'BO/package-lock.json', 'E2E/package.json', 'E2E/package-lock.json'],
};

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function list(folder) {
    return fs.readdirSync(path.join(ROOT, folder), { withFileTypes: true }).flatMap((entry) => {
        const file = `${folder}/${entry.name}`;
        if (['node_modules', 'dist', 'resultats'].includes(entry.name) || entry.name.startsWith('.')) return [];
        return entry.isDirectory() ? list(file) : [file];
    }).sort();
}

const print = (files) => hash(files.map((file) => `${file}\n${hash(fs.readFileSync(path.join(ROOT, file)))}`).join('\n'));

// Un fichier et tous ceux du back-office qu'il importe, de proche en proche, sauf `skipped`.
function closure(from, skipped = new Set()) {
    const found = new Set();
    const follow = (file) => {
        if (found.has(file) || skipped.has(file)) return;
        found.add(file);
        if (!file.endsWith('.ts')) return;
        for (const [, target] of read(file).matchAll(/(?:from\s*|import\s*\(?\s*|templateUrl:\s*|styleUrls?:\s*\[?\s*)['"](\.[^'"]+)['"]/g)) {
            const base = path.posix.join(path.posix.dirname(file), target);
            const reached = [base, `${base}.ts`, `${base}/index.ts`].find((name) => fs.statSync(path.join(ROOT, name), { throwIfNoEntry: false })?.isFile());
            if (!reached) throw new Error(`${file} : « ${target} » introuvable`);
            follow(reached);
        }
    };
    follow(from);
    return found;
}

// { commune: empreinte, '/lumos': empreinte… } : une page et ce qu'elle importe ; « commune » : tout ce qui n'est à aucune page.
function describePages(files) {
    const routes = 'BO/src/app/app.routes.ts';
    const text = read(routes);
    const components = Object.fromEntries([...text.matchAll(/import \{ (\w+) \} from '\.\/(Core\/[^']+)'/g)].map(([, name, file]) => [name, `BO/src/app/${file}.ts`]));
    const pages = [...text.matchAll(/path: '([\w-]+)', component: (\w+)/g)].map(([, route, name]) => [`/${route}`, components[name]]);
    const common = closure('BO/src/main.ts', new Set(pages.map(([, file]) => file)));
    const reached = new Set(common);
    const described = {};
    for (const [route, file] of pages) {
        const own = closure(file);
        own.forEach((name) => reached.add(name));
        described[route] = print([...own].sort());
    }
    // Styles, page d'accueil, réglages de construction… et tout fichier que personne n'importe. Les tests du back-office n'y comptent pas.
    const others = files.filter((file) => !reached.has(file) && !/\.spec\.ts$|^BO\/src\/testing\/|\.md$|tsconfig\.spec/.test(file));
    described.commune = print([...common, ...others].sort());
    return described;
}

// Tout ce dont un test peut dépendre, tel que le dépôt est maintenant.
function describe() {
    const code = {};
    for (const file of [...list('API'), ...list('E2E')].filter((name) => name.endsWith('.js'))) {
        code[file] = { whole: hash(read(file)), ...(file.startsWith('API/') && !file.endsWith('.test.js') && split(read(file), file)) };
    }
    const back = list('BO');
    const tool = print(list('outils').filter((file) => file.endsWith('.js')));
    const shared = Object.fromEntries(Object.entries(SHARED).map(([mode, files]) => [mode, hash(`${tool}${process.version}${print(files)}`)]));
    return {
        code,
        pages: describePages(back),
        shared,
        api: print(Object.keys(code).filter((file) => /^API\/(src|scripts)\/|^API\/[^/]+\.js$/.test(file))),
        e2e: print(Object.keys(code).filter((file) => /^E2E\/[^/]+\.js$/.test(file))),
        back: print(back.filter((file) => !file.endsWith('.md'))),
    };
}

const testsOf = (state, mode) => Object.keys(state.code).filter((file) => file.startsWith(`${MODES[mode]}/`) && /\.(test|spec)\.js$/.test(file));

// Chaque dépendance possible est une ligne « quoi empreinte » : un test est à jour si toutes les siennes existent encore.
function available(state) {
    const lines = new Set([`api ${state.api}`, `e2e ${state.e2e}`, `back ${state.back}`]);
    for (const [mode, value] of Object.entries(state.shared)) lines.add(`commun-${mode} ${value}`);
    for (const [page, value] of Object.entries(state.pages)) lines.add(`page:${page} ${value}`);
    for (const [file, { whole, rest, exported = {}, functions = [] }] of Object.entries(state.code)) {
        lines.add(`${file} ${whole}`);
        for (const piece of [...(rest ? [rest] : []), ...functions]) lines.add(`${file} ${piece.hash}`);
        for (const [name, piece] of Object.entries(exported)) lines.add(`${file}:${name} ${piece.hash}`);
    }
    return lines;
}

const wordsOf = (file) => read(file).match(/[\p{L}_$][\p{L}\d_$]*/gu) ?? [];

// Les lignes d'un test qui vient de réussir. `seen` : { fichier: débuts des fonctions appelées } ; `visited` : les pages ouvertes.
// null : on ne sait pas de quoi il dépend, il sera relancé à chaque fois.
function dependencies(state, mode, test, { seen = {}, visited = [] }) {
    const lines = new Set([`commun-${mode} ${state.shared[mode]}`, `${test} ${state.code[test].whole}`]);
    const names = new Set(wordsOf(test));
    const loaded = [];
    for (const [file, called] of Object.entries(seen)) {
        if (file === test) continue;
        const code = state.code[file];
        if (!code) return null;
        if (!code.rest) {
            lines.add(`${file} ${code.whole}`);
            wordsOf(file).forEach((name) => names.add(name));
            continue;
        }
        loaded.push(file);
        // Une fonction introuvable ici (les champs d'une classe) est lue avec le reste.
        const owners = [...called].map((start) => code.functions.find(({ from, end }) => start >= from && start < end)).filter(Boolean);
        for (const piece of [code.rest, ...owners]) {
            lines.add(`${file} ${piece.hash}`);
            piece.names.forEach((name) => names.add(name));
        }
    }
    // Ce que les autres fichiers donnent sous un nom employé par ce code. Un nom en amène d'autres : jusqu'à ce que rien ne s'ajoute.
    for (let size = -1; size !== lines.size;) {
        size = lines.size;
        for (const file of loaded) {
            for (const [name, piece] of Object.entries(state.code[file].exported)) {
                if (!names.has(name)) continue;
                lines.add(`${file}:${name} ${piece.hash}`);
                piece.names.forEach((other) => names.add(other));
            }
        }
    }
    if (!loaded.some((file) => file.startsWith('API/'))) return null;
    // Ce processus-là est coupé par le test, sans laisser de relevé.
    if (/\bspawn\(/.test(read(test))) lines.add(`api ${state.api}`);
    if (mode === 'e2e') {
        lines.add(`e2e ${state.e2e}`);
        lines.add(`page:commune ${state.pages.commune}`);
        for (const page of visited) {
            if (state.pages[page]) lines.add(`page:${page} ${state.pages[page]}`);
            else if (page !== '/') lines.add(`back ${state.back}`);
        }
    }
    return [...lines].sort();
}

const fileOf = (memory, test) => path.join(memory, `${test.replaceAll('/', '_')}.json`);

function recall(memory, test) {
    try {
        return JSON.parse(fs.readFileSync(fileOf(memory, test), 'utf8'));
    } catch {
        return [];
    }
}

function remember(memory, test, lines, ms) {
    fs.mkdirSync(memory, { recursive: true });
    const key = lines.join();
    const successes = [{ lines, ms }, ...recall(memory, test).filter((success) => success.lines.join() !== key)].slice(0, KEPT);
    // D'un coup : une autre session peut lire ce fichier au même moment.
    const draft = `${fileOf(memory, test)}.${process.pid}`;
    fs.writeFileSync(draft, JSON.stringify(successes));
    fs.renameSync(draft, fileOf(memory, test));
}

// [{ test, ms, why }], le plus long d'abord ; `why` : ce qui a changé depuis la réussite la plus proche, rien si le test est à jour.
function examine(tests, lines, memory) {
    return tests.map((test) => {
        const successes = recall(memory, test);
        const ms = successes[0]?.ms ?? UNKNOWN_MS;
        if (successes.length === 0) return { test, ms, why: ['aucune réussite gardée'] };
        const missing = successes.map((success) => success.lines.filter((line) => !lines.has(line))).sort((a, b) => a.length - b.length)[0];
        return { test, ms, why: [...new Set(missing.map((line) => line.slice(0, line.lastIndexOf(' '))))] };
    }).sort((a, b) => b.ms - a.ms);
}

module.exports = { available, dependencies, describe, examine, remember, testsOf };
