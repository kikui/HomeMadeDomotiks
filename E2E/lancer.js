// npm test : installe ce qui manque, construit le back-office, puis lance les essais. Ce qui suit « -- » va à Playwright.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function run(folder, command) {
    const { status, error } = spawnSync(command[0], command.slice(1), {
        cwd: path.join(__dirname, folder), stdio: 'inherit', shell: process.platform === 'win32',
    });
    if (error) console.error(error.message);
    if (status !== 0) process.exit(status ?? 1);
}

// npm écrit node_modules/.package-lock.json à la fin d'une installation : plus vieux que le nôtre, il ne vaut plus.
const modifiedAt = (...file) => fs.statSync(path.join(__dirname, ...file), { throwIfNoEntry: false })?.mtimeMs ?? 0;
const isInstalled = (folder) => modifiedAt(folder, 'node_modules', '.package-lock.json') >= modifiedAt(folder, 'package-lock.json');

for (const folder of ['../API', '../BO', '.']) {
    if (!isInstalled(folder)) run(folder, ['npm', 'ci']);
}
// Sans effet s'il est déjà là.
run('.', ['npx', 'playwright', 'install', '--only-shell', 'chromium']);
run('../BO', ['npm', 'run', 'build']);
run('.', ['npx', 'playwright', 'test', ...process.argv.slice(2)]);
