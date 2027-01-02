// Ce que les tests demandent avant de se lancer : les paquets et le navigateur, seulement s'ils manquent.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { LIBRARIES } = require('../E2E/navigateurs');
const { ROOT } = require('./traces');

// Lance la commande dans ce dossier du dépôt et rend son code de sortie ; s'arrête là s'il est mauvais, sauf mayFail.
function run(folder, command, { env = {}, mayFail = false } = {}) {
    const { status, error } = spawnSync(command[0], command.slice(1), {
        cwd: path.join(ROOT, folder), stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, ...env },
    });
    if (error) console.error(error.message);
    if (status !== 0 && !mayFail) process.exit(status ?? 1);
    return status ?? 1;
}

// npm écrit node_modules/.package-lock.json à la fin d'une installation : plus vieux que le nôtre, il ne vaut plus.
const modifiedAt = (...file) => fs.statSync(path.join(ROOT, ...file), { throwIfNoEntry: false })?.mtimeMs ?? 0;
const isInstalled = (folder) => modifiedAt(folder, 'node_modules', '.package-lock.json') >= modifiedAt(folder, 'package-lock.json');

function installPackages(...folders) {
    for (const folder of folders) if (!isInstalled(folder)) run(folder, ['npm', 'ci']);
}

// Sans effet s'ils sont déjà là. Avec installer-navigateurs.sh, les bibliothèques sont ailleurs : ne pas les chercher dans le système.
function installBrowsers(engines) {
    const skip = fs.existsSync(LIBRARIES) ? { PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS: '1' } : {};
    run('E2E', ['npx', 'playwright', 'install', '--only-shell', ...engines], { env: skip });
}

module.exports = { installBrowsers, installPackages, run };
