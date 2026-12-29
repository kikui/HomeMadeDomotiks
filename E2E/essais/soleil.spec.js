const { test, expect, expectToFit, login, open } = require('../essai');

test('un horaire et une règle suivent le soleil, et la page dit à quelle heure', async ({ page, maison }) => {
    // Vers 18 h dans la maison d'essai (maison.js).
    const { sunset } = await maison.read('soleil');
    expect(sunset).toMatch(/^1[78]:\d\d$/);

    await login(page, 'membre@exemple.test');
    await open(page, 'Règles');
    await page.getByRole('button', { name: 'Nouvel horaire' }).click();
    await page.getByLabel("Lancer l'ambiance").selectOption('Soirée film');
    await page.getByLabel('Heure ou soleil : À').selectOption('Coucher du soleil');
    await expect(page.getByText(`Aujourd'hui à ${sunset}.`)).toBeVisible();
    await page.getByLabel('Avant ou après : À').selectOption('15 min après');
    await expectToFit(page);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByRole('status')).toHaveText('« Soirée film 15 min après le coucher du soleil » est enregistré.');
    await expect(page.getByRole('heading', { name: 'Soirée film 15 min après le coucher du soleil' })).toBeVisible();

    await page.getByRole('button', { name: 'Modifier : Salon → Plafonnier' }).click();
    await page.getByLabel('Seulement à certaines heures').check();
    await page.getByLabel('Heure ou soleil : De').selectOption('Coucher du soleil');
    await page.getByLabel('Heure ou soleil : à').selectOption('Lever du soleil');
    await expectToFit(page);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByText(`du coucher du soleil au lever du soleil (aujourd'hui, de ${sunset} à`)).toBeVisible();

    const [{ horaires }, { regles }] = [await maison.read('horaires'), await maison.read('regles')];
    expect(horaires.map(({ time }) => time)).toEqual(['23:00', 'sunset+15']);
    expect(regles.map(({ from, to }) => [from, to])).toEqual([['sunset', 'sunrise']]);
});
