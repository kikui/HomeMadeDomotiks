const { test, expect, expectToFit, login, open } = require('../essai');

test('« D’ici demain soir » suit ce qu’on règle : horaire, pause, horaire coupé, puis mode absence', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    await open(page, 'Règles');
    const prevu = page.getByRole('region', { name: "D'ici demain soir" });
    const lines = prevu.getByRole('listitem');
    // « Bonne nuit », tous les soirs dans la démo.
    await expect(lines).toHaveText([/^23:00\s*Ambiance «\sBonne nuit\s»\s*Sauter$/, /^23:00\s*Ambiance «\sBonne nuit\s»\s*Sauter$/]);
    await expect(prevu.getByRole('heading', { level: 3 })).toHaveText(["Aujourd'hui", /^Demain, /]);

    await page.getByRole('button', { name: 'Nouvel horaire' }).click();
    await page.getByLabel('Lancer').selectOption('Le robot aspirateur');
    await page.getByLabel('À', { exact: true }).fill('20:15');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    // Six heures de pause passent en six minutes dans la démo.
    await page.getByRole('combobox', { name: 'Pause : Salon' }).selectOption('pendant 6 h');
    await expect(lines).toHaveText([
        /^1[45]:\d\d\s*Fin de la pause des règles : Salon$/, /^20:15\s*Robot aspirateur\s*Sauter$/, /^23:00/, /^20:15\s*Robot aspirateur\s*Sauter$/, /^23:00/,
    ]);
    await expectToFit(page);

    await page.getByLabel('Actif : Bonne nuit à 23:00').click();
    await expect(lines).toHaveText([/pause/, /^20:15/, /^20:15/]);

    await page.getByRole('button', { name: 'Je pars : tout éteindre' }).click();
    await expect(prevu).toContainText('Mode absence : aucun horaire ni réveil avant le retour.');
    await expect(lines).toHaveText([/pause/]);
    expect((await maison.read('prevu')).isAway).toBe(true);
});

test('« pas de Bonne nuit ce soir » : sautée une fois depuis la liste, puis rétablie', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    await open(page, 'Règles');
    const lines = page.getByRole('region', { name: "D'ici demain soir" }).getByRole('listitem');
    const skipped = async () => (await maison.read('horaires')).horaires.map((horaire) => horaire.skipped.length);
    await page.getByRole('button', { name: /^Sauter : Ambiance «\sBonne nuit\s», aujourd'hui à 23:00$/ }).click();
    await expect(page.getByRole('status')).toHaveText(/^Sauté : Ambiance «\sBonne nuit\s», aujourd'hui à 23:00\.$/);
    await expect(lines).toHaveText([/Sauté cette fois\.\s*Rétablir$/, /»\s*Sauter$/]);
    await expect(page.getByText(/^Pas de lancement \w+ \d+/)).toBeVisible();
    expect(await skipped()).toEqual([1]);
    await expectToFit(page);

    // Toujours là en revenant sur la page.
    await open(page, 'Lumos');
    await open(page, 'Règles');
    await page.getByRole('button', { name: /^Rétablir : Ambiance/ }).click();
    await expect(lines).toHaveText([/»\s*Sauter$/, /»\s*Sauter$/]);
    expect(await skipped()).toEqual([0]);
    expect((await maison.read('journal')).events.map(({ text }) => text.replace(/, .* 23:00/, ''))).toEqual(['Horaire rétabli : ambiance « Bonne nuit »', 'Horaire sauté : ambiance « Bonne nuit »']);
});
