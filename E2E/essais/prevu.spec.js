const { test, expect, expectToFit, login, open } = require('../essai');

test('« D’ici demain soir » suit ce qu’on règle : horaire, pause, horaire coupé, puis mode absence', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    await open(page, 'Règles');
    const prevu = page.getByRole('region', { name: "D'ici demain soir" });
    const lines = prevu.getByRole('listitem');
    // « Bonne nuit », tous les soirs dans la démo.
    await expect(lines).toHaveText([/^23:00\s*Ambiance «\sBonne nuit\s»$/, /^23:00\s*Ambiance «\sBonne nuit\s»$/]);
    await expect(prevu.getByRole('heading', { level: 3 })).toHaveText(["Aujourd'hui", /^Demain, /]);

    await page.getByRole('button', { name: 'Nouvel horaire' }).click();
    await page.getByLabel('Lancer').selectOption('Le robot aspirateur');
    await page.getByLabel('À', { exact: true }).fill('20:15');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    // Six heures de pause passent en six minutes dans la démo.
    await page.getByRole('combobox', { name: 'Pause : Salon' }).selectOption('pendant 6 h');
    await expect(lines).toHaveText([
        /^1[45]:\d\d\s*Fin de la pause des règles : Salon$/, /^20:15\s*Robot aspirateur$/, /^23:00/, /^20:15\s*Robot aspirateur$/, /^23:00/,
    ]);
    await expectToFit(page);

    await page.getByLabel('Actif : Bonne nuit à 23:00').click();
    await expect(lines).toHaveText([/pause/, /^20:15/, /^20:15/]);

    await page.getByRole('button', { name: 'Je pars : tout éteindre' }).click();
    await expect(prevu).toContainText('Mode absence : aucun horaire ni réveil avant le retour.');
    await expect(lines).toHaveText([/pause/]);
    expect((await maison.read('prevu')).isAway).toBe(true);
});
