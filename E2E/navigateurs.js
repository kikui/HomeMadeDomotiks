// Le navigateur des essais : NAVIGATEUR=firefox, ou webkit (le moteur de Safari) ; Chromium sans rien dire.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ENGINE = process.env.NAVIGATEUR || 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(ENGINE) && !process.argv[1]?.endsWith('lancer.js')) {
    throw new Error(`NAVIGATEUR=${ENGINE} : choisir chromium, firefox ou webkit.`);
}
// Ce que installer-navigateurs.sh a posé, là où rien ne s'installe dans le système.
const LIBRARIES = path.join(os.homedir(), 'navigateurs');

function environment() {
    if (!fs.existsSync(LIBRARIES)) return process.env;
    const lib = path.join(LIBRARIES, 'usr/lib/x86_64-linux-gnu');
    // Playwright ne regarde que les bibliothèques du système. Lu à son chargement : require('./navigateurs') vient donc avant le sien.
    if (ENGINE !== 'chromium') process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
    return {
        ...process.env,
        LD_LIBRARY_PATH: lib,
        GIO_EXTRA_MODULES: path.join(lib, 'gio/modules'),
        __EGL_VENDOR_LIBRARY_DIRS: path.join(LIBRARIES, 'usr/share/glvnd/egl_vendor.d'),
        LIBGL_ALWAYS_SOFTWARE: '1',
        // Un conteneur sans droits n'en laisse pas créer un second : Firefox plante (contenu), ou ne décode plus aucun son (RDD, utility).
        // Il n'ouvre ici que notre site.
        MOZ_DISABLE_CONTENT_SANDBOX: '1',
        MOZ_DISABLE_RDD_SANDBOX: '1',
        MOZ_DISABLE_UTILITY_SANDBOX: '1',
    };
}

module.exports = { ENGINE, ENVIRONMENT: environment(), LIBRARIES };
