// npm test : installe ce qui manque, construit le back-office, puis lance les essais. Ce qui suit « -- » va à Playwright.
// Dans Chromium, ou ceux que nomme NAVIGATEUR (« firefox », « webkit », ou les deux : « firefox,webkit »), l'un après l'autre.
const { installBrowsers, installPackages, run } = require('../outils/installer');

const engines = (process.env.NAVIGATEUR || 'chromium').split(',');

installPackages('API', 'BO', 'E2E');
installBrowsers(engines);
run('BO', ['npm', 'run', 'build']);
// Tous, même si le premier a des échecs.
const results = engines.map((engine) => run('E2E', ['npx', 'playwright', 'test', ...process.argv.slice(2)], { env: { NAVIGATEUR: engine }, mayFail: true }));
process.exit(results.find((status) => status !== 0) ?? 0);
