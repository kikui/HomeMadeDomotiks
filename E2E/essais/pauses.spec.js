const { test, expect, expectToFit, login, open } = require('../essai');

test('mettre le salon en pause : entrer n’allume plus rien ; reprendre, et la règle allume de nouveau', async ({ page, maison }) => {
    const salon = async () => (await maison.read('regles')).rooms.find(({ room }) => room === 'Salon');
    const isPresent = async () => (await maison.read('capteurs')).capteurs.find(({ id }) => id === 'salon').measures.presence;
    const pause = page.getByRole('combobox', { name: 'Pause : Salon' });
    await login(page, 'membre@exemple.test');
    await open(page, 'Règles');
    // Dans la démo, une minute de pause passe en une seconde.
    await pause.selectOption('pendant 6 h');
    await expect(page.getByRole('status')).toHaveText('Règles en pause pendant 6 h : Salon.');
    await expect(pause).toContainText(/En pause encore 5 h \d\d/);
    await expect(page.getByRole('listitem').filter({ hasText: 'Salon → Plafonnier' })).toContainText(/En pause encore 5 h \d\d/);
    await expectToFit(page);
    expect((await salon()).minutesLeft).toBeGreaterThan(300);

    await maison.walks('salon');
    await expect.poll(isPresent).toBe(true);
    // Le temps de plusieurs échanges : une règle allume en moins d'une seconde.
    await page.waitForTimeout(2500);
    expect(await maison.lamps()).toEqual({ plafond: false, chevet: false, bande: false });

    await page.getByRole('button', { name: 'Reprendre : Salon' }).click();
    await expect(page.getByRole('status')).toHaveText('Les règles reprennent : Salon.');
    expect((await salon()).minutesLeft).toBeNull();
    for (const present of [false, true]) {
        await maison.walks('salon');
        await expect.poll(isPresent).toBe(present);
    }
    await expect.poll(() => maison.lamps()).toEqual({ plafond: true, chevet: false, bande: false });

    await page.getByRole('link', { name: 'Journal de la maison' }).click();
    await expect(page.getByText('Pause des règles annulée : Salon')).toBeVisible();
    await expect(page.getByText('Règles en pause pendant 6 h : Salon')).toBeVisible();
});
