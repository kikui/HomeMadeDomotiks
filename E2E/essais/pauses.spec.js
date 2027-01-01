const { test, expect, expectToFit, knowVoice, login, open, speak } = require('../essai');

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

test('« pas d’automatismes au salon pendant six heures », puis « reprends les règles » : la page Règles suit', async ({ page, maison }) => {
    const left = async () => (await maison.read('regles')).rooms.find(({ room }) => room === 'Salon').minutesLeft;
    const pause = page.getByRole('combobox', { name: 'Pause : Salon' });
    await login(page, 'membre@exemple.test');
    await knowVoice(page, maison, 'membre@exemple.test');
    await open(page, 'Règles');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    await say('Pas d’automatismes au salon');
    await expect(page.getByRole('alert')).toContainText('Pendant combien de temps ?');
    expect(await left()).toBeNull();

    await say('Pas d’automatismes au salon pendant six heures');
    await expect(page.getByText(/Règles en pause pendant 6 h : Salon\. À confirmer\.$/)).toBeVisible();
    expect(await left()).toBeNull();
    await expectToFit(page);
    await page.getByRole('button', { name: 'Confirmer', exact: true }).click();
    await expect(page.getByText(/^Règles en pause pendant 6 h : Salon\.$/)).toBeVisible();
    await expect(pause).toContainText(/En pause encore 5 h \d\d/);
    expect(await left()).toBeGreaterThan(240);
    await expectToFit(page);

    await say('Reprends les règles du salon');
    await expect(page.getByText(/Les règles reprennent : Salon\.$/)).toBeVisible();
    await expect(pause).toContainText('Mettre en pause…');
    expect(await left()).toBeNull();
});
