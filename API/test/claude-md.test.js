// CLAUDE.md est lu au début de chaque session : il reste court, et son sommaire mène à tout le détail de docs/.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const racine = path.join(__dirname, '..', '..');
const memoire = fs.readFileSync(path.join(racine, 'CLAUDE.md'), 'utf8');

test('CLAUDE.md reste court : le détail va dans docs/', () => {
  assert.ok(memoire.length <= 16000, `${memoire.length} caractères, 16 000 au plus : déplacer du détail dans docs/`);
});

test('le sommaire cite chaque fichier de docs/, et rien qui manque', () => {
  const presents = fs.readdirSync(path.join(racine, 'docs')).filter((nom) => nom.endsWith('.md')).map((nom) => `docs/${nom}`);
  const cites = [...new Set(memoire.match(/docs\/[\w-]+\.md/g))];
  assert.deepEqual(cites.sort(), presents.sort());
});
