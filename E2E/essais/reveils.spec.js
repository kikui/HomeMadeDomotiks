const { test, expect, expectToFit, login, open, lamp } = require('../essai');

const bande = async (maison) => (await maison.read('lumos')).lumos.find(({ id }) => id === 'bande');

test('un réveil réglé dans la page monte la lumière peu à peu, et s’arrête dès qu’on éteint la lampe', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    await open(page, 'Règles');
    await page.getByRole('button', { name: 'Nouveau réveil' }).click();
    // Il est 14 h passées dans la maison d'essai. Réglé pour dans quelques minutes : la montée commence aussitôt.
    const [start, end] = [new Date(), new Date(Date.now() + 4 * 60_000)];
    const time = `${end.getUTCHours() === start.getUTCHours() ? 14 : 15}:${String(end.getUTCMinutes()).padStart(2, '0')}`;
    await page.getByLabel('Heure du réveil').fill(time);
    for (const day of ['samedi', 'dimanche']) await page.getByLabel(day).check();
    await page.getByLabel('Intensité au réveil').fill('100');
    await expectToFit(page);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByRole('status')).toHaveText(`« Bande LED à ${time} » est enregistré.`);
    await expect(page.getByText('La lumière monte en ce moment.')).toBeVisible();

    await expect.poll(async () => (await bande(maison)).brightness, { timeout: 20_000 }).toBeLessThan(4);
    await expect.poll(async () => (await bande(maison)).brightness, { timeout: 20_000 }).toBeGreaterThanOrEqual(4);
    expect((await bande(maison)).brightness).toBeLessThan(20);

    await open(page, 'Lumos');
    await lamp(page, 'Bande LED').click();
    await expect(lamp(page, 'Bande LED')).toContainText('Éteinte');
    // Éteinte, elle retrouve son intensité de tous les jours, et ne se rallume pas.
    await expect.poll(async () => (await bande(maison)).brightness).toBe(60);
    await page.waitForTimeout(5000);
    expect(await maison.lamps()).toEqual({ plafond: false, chevet: false, bande: false });

    await open(page, 'Règles');
    await expect(page.getByText('Arrêté : la lampe a été changée pendant la montée.')).toBeVisible();
    expect((await maison.read('journal')).events.map(({ text, how }) => [text, how])).toEqual([
        [expect.stringMatching(/^Réveil en lumière arrêté à \d+ % : Bande LED$/), 'Lampe changée pendant la montée'],
        ['Réveil en lumière : Bande LED', `Réveil : ${time}`],
    ]);
});
