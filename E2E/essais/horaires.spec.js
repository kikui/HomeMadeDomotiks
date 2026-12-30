const { test, expect, expectToFit, login, open, lamp } = require('../essai');

// Il est 14 h passées dans la maison d'essai : un autre fuseau, les mêmes minutes. Lancé à 59, l'essai finit à 15 h.
const maisonTime = (date, start) =>
    `${date.getUTCHours() === start.getUTCHours() ? 14 : 15}:${String(date.getUTCMinutes()).padStart(2, '0')}`;

// Un seul essai pour les deux : chacun attendrait sinon sa minute.
test('deux horaires réglés dans la page lancent « Soirée film » et le robot aspirateur tout seuls, une seule fois', async ({ page, maison }) => {
    const start = new Date();
    // L'attente de la minute suivante, en plus du reste.
    test.setTimeout(150_000);
    await login(page, 'membre@exemple.test');
    await lamp(page, 'Plafonnier').click();
    await expect(lamp(page, 'Plafonnier')).toContainText('Allumée');

    await open(page, 'Règles');
    await expect(page.getByRole('heading', { name: 'Bonne nuit à 23:00' })).toBeVisible();
    // La minute suivante, ou celle d'après s'il ne reste pas le temps d'enregistrer les deux.
    const time = maisonTime(new Date(Date.now() + (new Date().getUTCSeconds() > 40 ? 120_000 : 60_000)), start);
    for (const [choice, name] of [['Soirée film', 'Soirée film'], ['Le robot aspirateur', 'Robot aspirateur']]) {
        await page.getByRole('button', { name: 'Nouvel horaire' }).click();
        await page.getByLabel('Lancer').selectOption(choice);
        await expectToFit(page);
        await page.getByLabel('À', { exact: true }).fill(time);
        await page.getByRole('button', { name: 'Enregistrer' }).click();
        await expect(page.getByRole('status')).toHaveText(`« ${name} à ${time} » est enregistré.`);
    }
    expect(await maison.lamps()).toEqual({ plafond: true, chevet: false, bande: false });
    expect((await maison.read('robot')).status).toBe('docked');

    await expect.poll(() => maison.lamps(), { timeout: 130_000 }).toEqual({ plafond: false, chevet: false, bande: true });
    await expect.poll(async () => (await maison.read('robot')).status).toBe('cleaning');
    await expect(page.getByText(/Dernier lancement/)).toHaveCount(2, { timeout: 10_000 });

    // Arrêté à la main dans la même minute, ou presque : il ne repart pas.
    await open(page, 'Robot');
    await page.getByRole('button', { name: 'Arrêter' }).click();
    await page.waitForTimeout(3000);
    expect((await maison.read('robot')).status).toBe('idle');
    const { horaires } = await maison.read('horaires');
    expect(horaires.filter(({ last }) => last).map((horaire) => [horaire.time, horaire.last.problem])).toEqual([[time, null], [time, null]]);
    expect((await maison.read('journal')).events.map(({ text, how }) => [text, how]).sort())
        .toEqual([['Ambiance « Soirée film » lancée', `Horaire : ${time}`], ['Robot aspirateur lancé', `Horaire : ${time}`]]);
});
