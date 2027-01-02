// Découpe un fichier de l'API en morceaux qui se comparent d'une version à l'autre : ses fonctions, et le reste, lu au chargement.
// Fonctionnement et limites : docs/tests.md.
const crypto = require('node:crypto');
const path = require('node:path');

const hash = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);

const isFunction = (node) => ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node?.type);
const isMethod = (node) => node.type === 'MethodDefinition' || (node.type === 'Property' && (node.method || node.kind !== 'init'));

function* childrenOf(node) {
    for (const value of Object.values(node)) {
        for (const child of Array.isArray(value) ? value : [value]) if (typeof child?.type === 'string') yield child;
    }
}

// Les fonctions qui ne sont dans aucune autre. `from` : là où V8 les fait commencer (le nom d'une méthode) ; `start` : leur corps.
function findFunctions(node, found = []) {
    for (const child of childrenOf(node)) {
        if (isFunction(child)) found.push({ from: child.start, start: child.start, end: child.end });
        else if (isMethod(child) && isFunction(child.value)) {
            found.push({ from: child.start, start: child.value.start, end: child.end });
            if (child.computed) findFunctions(child.key, found);
        } else findFunctions(child, found);
    }
    return found;
}

const isRequire = (node) => node?.type === 'CallExpression' && node.callee.name === 'require' && node.arguments[0]?.type === 'Literal';
const isPackage = (name) => !name.startsWith('.') && !name.startsWith('node:');

function namesIn(pattern) {
    if (!pattern) return [];
    if (pattern.type === 'Identifier') return [pattern.name];
    if (pattern.type === 'Property') return namesIn(pattern.value);
    if (pattern.type === 'AssignmentPattern') return namesIn(pattern.left);
    return [...childrenOf(pattern)].flatMap(namesIn);
}

// `exports.nom` ou `module.exports.nom` : « nom ».
function exportedName({ type, object, property, computed } = {}) {
    if (type !== 'MemberExpression' || computed) return null;
    const isExports = object.name === 'exports' || (object.object?.name === 'module' && object.property?.name === 'exports');
    return isExports ? property.name : null;
}

// `Object.assign(exports, { … })`
const isExportAll = (node) => node?.type === 'CallExpression' && node.callee.object?.name === 'Object' && node.callee.property?.name === 'assign'
    && node.arguments[0]?.name === 'exports' && node.arguments.length === 2 && node.arguments[1].type === 'ObjectExpression';

/**
 * { rest, exported: { nom: … }, functions: [{ from, end, … }] }, chacun avec son empreinte `hash` et les noms qu'il emploie, `names`. Une
 * empreinte couvre aussi les constantes et les `require` du fichier dont le morceau se sert. `exported` : ce qui sort du fichier sous un nom ;
 * `rest` : tout ce qui agit d'autre au chargement. Commentaires et espaces ne comptent pas.
 * Un fichier que Node ne saurait pas lire lève une erreur.
 */
function split(source, file = '') {
    const acorn = require(path.join(__dirname, '../API/node_modules/acorn'));
    const tokens = [];
    const tree = acorn.parse(source, {
        ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true, allowHashBang: true, onToken: tokens, sourceFile: file,
    });
    const functions = findFunctions(tree);

    const read = ({ start, end }, holes = []) => {
        const words = [];
        const names = new Set();
        let last = start;
        for (const token of tokens) {
            if (token.start < start || token.end > end || token.start === token.end) continue;
            if (holes.some((hole) => token.start >= hole.start && token.end <= hole.end)) continue;
            words.push(source.slice(last, token.start).includes('\n') ? '\n' : ' ', source.slice(token.start, token.end));
            last = token.end;
            if (token.type.label === 'name') names.add(token.value);
        }
        return { text: words.join('').trim(), names };
    };

    // Chaque nom du fichier, et le texte qui le définit ; `isFree` : ne compte que pour qui s'en sert.
    const definitions = new Map();
    const exported = new Map();
    const pieces = [];
    const packages = new Set();
    const define = (names, node, isFree, exports = []) => {
        const piece = { ...read(node, functions), isFree };
        for (const [known, added] of [[definitions, names], [exported, exports]]) {
            for (const name of added) {
                // Deux définitions du même nom : la seconde remplace la première, tout compte.
                const before = known.get(name);
                if (before) before.isFree = piece.isFree = false;
                known.set(name, piece);
            }
        }
        pieces.push(piece);
    };
    // Une base, un serveur, un routeur : les créer agit sur la maison dès le chargement.
    const isPassive = (node) => ![...read(node, functions).names].some((name) => packages.has(name));
    const exportAll = ({ properties }) => {
        for (const property of properties) {
            if (property.type === 'Property' && !property.computed) define([], property, isPassive(property), [property.key.name ?? property.key.value]);
            else define([], property, false);
        }
    };

    for (const node of tree.body) {
        if (node.type === 'FunctionDeclaration') {
            definitions.set(node.id.name, { text: `function ${node.id.name}`, names: new Set(), isFree: !definitions.has(node.id.name) });
        } else if (node.type === 'VariableDeclaration') {
            for (const declarator of node.declarations) {
                const names = namesIn(declarator.id);
                if (isRequire(declarator.init)) {
                    if (isPackage(declarator.init.arguments[0].value)) names.forEach((name) => packages.add(name));
                    define(names, declarator, true);
                } else {
                    // `const MAX = exports.MAX = 3`
                    const name = declarator.init?.type === 'AssignmentExpression' && exportedName(declarator.init.left);
                    define(names, declarator, isPassive(declarator), name ? [name] : []);
                }
            }
        } else if (node.type === 'ExpressionStatement' && node.expression.type === 'AssignmentExpression') {
            const { left, right } = node.expression;
            const name = exportedName(left);
            if (name) define([], node, isPassive(node), [name]);
            else if (left.object?.name === 'module' && left.property?.name === 'exports' && right.type === 'ObjectExpression') exportAll(right);
            else define([], node, false);
        } else if (isExportAll(node.expression)) {
            exportAll(node.expression.arguments[1]);
        } else if (node.type === 'ClassDeclaration') {
            define([node.id.name], node, isPassive(node));
        } else if (node.type !== 'EmptyStatement') {
            define([], node, false);
        }
    }

    // Avec tout ce que le texte nomme, de proche en proche.
    const describe = (...parts) => {
        const used = new Set();
        const all = new Set();
        const follow = (name) => {
            all.add(name);
            const piece = definitions.get(name);
            if (!piece || used.has(piece)) return;
            used.add(piece);
            piece.names.forEach(follow);
        };
        parts.forEach(({ names }) => names.forEach(follow));
        return { hash: hash([...parts.map(({ text }) => text), '', ...[...used].map((piece) => piece.text).sort()].join('\u0000')), names: [...all] };
    };
    return {
        rest: describe(...pieces.filter((piece) => !piece.isFree)),
        exported: Object.fromEntries([...exported].map(([name, piece]) => [name, describe(piece)])),
        functions: functions.map(({ from, start, end }) => ({ from, end, ...describe(read({ start, end })) })),
    };
}

module.exports = { hash, split };
