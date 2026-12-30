const { test, expect, expectToFit, login, open, lamp } = require('../essai');

// Il est 14 h passées dans la maison d'essai : un autre fuseau, les mêmes minutes. Lancé à 59, l'essai finit à 15 h.
const maisonTime = (date, start) =>
    `${date.getUTCHours() === start.getUTCHours() ? 14 : 15}:${String(date.getUTCMinutes()).padStart(2, '0')}`;

test('un horaire réglé dans la page lance « Soirée film » tout seul', async ({ page, maison }) => {
    const start = new Date();
    // L'attente de la minute suivante, en plus du reste.
    test.setTimeout(150_000);
    await login(page, 'membre@exemple.test');
    await lamp(page, 'Plafonnier').click();
    await expect(lamp(page, 'Plafonnier')).toContainText('Allumée');

    await open(page, 'Règles');
    await expect(page.getByRole('heading', { name: 'Bonne nuit à 23:00' })).toBeVisible();
    await page.getByRole('button', { name: 'Nouvel horaire' }).click();
    await page.getByLabel('Lancer').selectOption('Soirée film');
    await expectToFit(page);
    // La minute suivante, ou celle d'après s'il ne reste pas le temps d'enregistrer.
    const time = maisonTime(new Date(Date.now() + (new Date().getUTCSeconds() > 50 ? 120_000 : 60_000)), start);
    await page.getByLabel('À', { exact: true }).fill(time);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByRole('status')).toHaveText(`« Soirée film à ${time} » est enregistré.`);
    expect(await maison.lamps()).toEqual({ plafond: true, chevet: false, bande: false });

    await expect.poll(() => maison.lamps(), { timeout: 130_000 }).toEqual({ plafond: false, chevet: false, bande: true });
    await expect(page.getByText(/Dernier lancement/)).toBeVisible({ timeout: 10_000 });
    const { horaires } = await maison.read('horaires');
    expect(horaires.filter(({ last }) => last).map((horaire) => [horaire.time, horaire.last.problem])).toEqual([[time, null]]);
    expect((await maison.read('journal')).events.map(({ text, how }) => [text, how])).toEqual([['Ambiance « Soirée film » lancée', `Horaire : ${time}`]]);
});

test('un horaire réglé dans la page lance le robot aspirateur, une seule fois', async ({ page, maison }) => {
    const start = new Date();
    test.setTimeout(150_000);
    await login(page, 'membre@exemple.test');
    await open(page, 'Règles');
    await page.getByRole('button', { name: 'Nouvel horaire' }).click();
    await page.getByLabel('Lancer').selectOption('Le robot aspirateur');
    await expect(page.getByText('Il nettoie une fois')).toBeVisible();
    await expectToFit(page);
    const time = maisonTime(new Date(Date.now() + (new Date().getUTCSeconds() > 50 ? 120_000 : 60_000)), start);
    await page.getByLabel('À', { exact: true }).fill(time);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByRole('heading', { name: `Robot aspirateur à ${time}` })).toBeVisible();
    expect((await maison.read('robot')).status).toBe('docked');

    await expect.poll(async () => (await maison.read('robot')).status, { timeout: 130_000 }).toBe('cleaning');
    await expect(page.getByText(/Dernier lancement/)).toBeVisible({ timeout: 10_000 });
    await open(page, 'Robot');
    await page.getByRole('button', { name: 'Arrêter' }).click();
    // Toujours la même minute, ou presque : arrêté à la main, il ne repart pas.
    await page.waitForTimeout(3000);
    expect((await maison.read('robot')).status).toBe('idle');
    expect((await maison.read('journal')).events.map(({ text, how }) => [text, how])).toEqual([['Robot aspirateur lancé', `Horaire : ${time}`]]);
});
