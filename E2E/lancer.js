// npm test : installe ce qui manque, construit le back-office, puis lance les essais. Ce qui suit « -- » va à Playwright.
// Dans Chromium, ou ceux que nomme NAVIGATEUR (« firefox », « webkit », ou les deux : « firefox,webkit »), l'un après l'autre.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { LIBRARIES } = require('./navigateurs');

const engines = (process.env.NAVIGATEUR || 'chromium').split(',');

// Rend le code de sortie ; s'arrête là s'il est mauvais, sauf mayFail.
function run(folder, command, { env = {}, mayFail = false } = {}) {
    const { status, error } = spawnSync(command[0], command.slice(1), {
        cwd: path.join(__dirname, folder), stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, ...env },
    });
    if (error) console.error(error.message);
    if (status !== 0 && !mayFail) process.exit(status ?? 1);
    return status ?? 1;
}

// npm écrit node_modules/.package-lock.json à la fin d'une installation : plus vieux que le nôtre, il ne vaut plus.
const modifiedAt = (...file) => fs.statSync(path.join(__dirname, ...file), { throwIfNoEntry: false })?.mtimeMs ?? 0;
const isInstalled = (folder) => modifiedAt(folder, 'node_modules', '.package-lock.json') >= modifiedAt(folder, 'package-lock.json');

for (const folder of ['../API', '../BO', '.']) {
    if (!isInstalled(folder)) run(folder, ['npm', 'ci']);
}
// Sans effet s'ils sont déjà là. Avec installer-navigateurs.sh, les bibliothèques sont ailleurs : ne pas les chercher dans le système.
const skip = fs.existsSync(LIBRARIES) ? { PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS: '1' } : {};
run('.', ['npx', 'playwright', 'install', '--only-shell', ...engines], { env: skip });
run('../BO', ['npm', 'run', 'build']);
// Tous, même si le premier a des échecs.
const results = engines.map((engine) => run('.', ['npx', 'playwright', 'test', ...process.argv.slice(2)], { env: { NAVIGATEUR: engine }, mayFail: true }));
process.exit(results.find((status) => status !== 0) ?? 0);
