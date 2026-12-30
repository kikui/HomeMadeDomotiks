const { test, expect, expectToFit, login, lamp, learnVoice, open, speak } = require('../essai');

test('éteindre et allumer une pièce entière, au doigt puis à la voix', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Chambre', 'Salon']);
    await lamp(page, 'Lampe de chevet').click();
    await page.getByRole('button', { name: 'Tout allumer : Salon' }).click();
    await expect.poll(() => maison.lamps()).toEqual({ plafond: true, chevet: true, bande: true });

    await page.getByRole('button', { name: 'Tout éteindre : Salon' }).click();
    await expect(lamp(page, 'Bande LED')).toContainText('Éteinte');
    await expect.poll(() => maison.lamps()).toEqual({ plafond: false, chevet: true, bande: false });

    await learnVoice(page);
    await open(page, 'Lumos');
    await maison.hears('Allume le salon');
    await speak(page, 'Parler');
    await expect(page.getByText('Allumé : Plafonnier, Bande LED.')).toBeVisible();
    await expect.poll(() => maison.lamps()).toEqual({ plafond: true, chevet: true, bande: true });

    // Un constat n'est pas un ordre.
    await maison.hears('Il était dans le salon');
    await speak(page, 'Parler');
    await expect(page.getByRole('alert')).toContainText('Pour toute une pièce (Salon)');
    expect(await maison.lamps()).toEqual({ plafond: true, chevet: true, bande: true });
});

test('une règle allume toute la pièce où quelqu’un entre', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    await lamp(page, 'Bande LED').click();
    await expect.poll(() => maison.lamps()).toEqual({ plafond: false, chevet: false, bande: true });

    await open(page, 'Règles');
    await page.getByRole('button', { name: 'Modifier : Salon → Plafonnier' }).click();
    await page.getByLabel('Allumer').selectOption('Toute la pièce : Salon');
    await expectToFit(page);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByRole('status')).toHaveText('« Salon → toute la pièce » est enregistrée.');
    const [{ lamp: une, room }] = (await maison.read('regles')).regles;
    expect([une, room]).toEqual([null, 'Salon']);

    await maison.walks('salon');
    await expect.poll(() => maison.lamps()).toEqual({ plafond: true, chevet: false, bande: true });
    // La bande était déjà allumée : elle n'est pas à la règle.
    await open(page, 'Règles');
    await page.getByRole('link', { name: 'Journal de la maison' }).click();
    await expect(page.getByText('Allumé : Plafonnier', { exact: true })).toBeVisible();
});

test('une lampe éteinte au doigt ne se rallume pas quand le capteur revoit quelqu’un', async ({ page, maison }) => {
    const isPresent = async () => (await maison.read('capteurs')).capteurs.find(({ id }) => id === 'salon').measures.presence;
    await login(page, 'membre@exemple.test');
    await maison.walks('salon');
    await expect(lamp(page, 'Plafonnier')).toContainText('Allumée');
    await lamp(page, 'Plafonnier').click();
    await expect.poll(() => maison.lamps()).toEqual({ plafond: false, chevet: false, bande: false });

    for (const present of [false, true]) {
        await maison.walks('salon');
        await expect.poll(isPresent).toBe(present);
    }
    // Le temps de plusieurs échanges : une règle allume en moins d'une seconde.
    await page.waitForTimeout(2500);
    expect(await maison.lamps()).toEqual({ plafond: false, chevet: false, bande: false });
});
