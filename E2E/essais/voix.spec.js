const { test, expect, expectToFit, login, lamp, learnVoice, open, speak } = require('../essai');

test('à la voix : la température d’une pièce, l’aspirateur, puis partir et revenir', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await lamp(page, 'Plafonnier').click();
    await expect.poll(async () => (await maison.lamps()).plafond).toBe(true);
    await learnVoice(page);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };

    await say('Quelle est la température du salon ?');
    await expect(page.getByText(/Salon : [\d,]+ °C\./)).toBeVisible();

    await say('Lance l’aspirateur');
    await expect(page.getByText('Robot aspirateur lancé.')).toBeVisible();
    expect((await maison.read('robot')).status).toBe('cleaning');
    await say('Arrête l’aspirateur');
    await expect(page.getByText('Robot aspirateur arrêté.')).toBeVisible();
    expect((await maison.read('robot')).status).toBe('idle');

    // Une phrase qui commence comme un départ n'en est pas un.
    await say('Je m’en vais me coucher');
    await expect(page.getByRole('alert')).toContainText('Je m’en vais me coucher');
    expect((await maison.read('absence')).isActive).toBe(false);

    await say('Je m’en vais');
    await expect(page.getByText(/Mode absence activé/)).toBeVisible();
    await expect(lamp(page, 'Plafonnier')).toContainText('Éteinte');
    await expect.poll(async () => (await maison.read('robot')).status).toBe('cleaning');
    expect((await maison.read('absence')).isActive).toBe(true);

    await say('Je suis rentré');
    await expect(page.getByText(/mode absence terminé/)).toBeVisible();
    expect((await maison.read('absence')).isActive).toBe(false);
});

// Dans la démo, une minute de minuterie passe en une seconde.
test('à la voix : éteindre une pièce au bout d’un temps choisi, et annuler', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await learnVoice(page);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    await say('Allume tout');
    await expect.poll(() => maison.lamps()).toEqual({ plafond: true, chevet: true, bande: true });

    await say('Éteins le salon dans deux heures');
    await expect(page.getByText("S'éteint dans 2 h : Salon.")).toBeVisible();
    const cancel = page.getByRole('button', { name: 'Annuler la minuterie : toute la pièce Salon' });
    await expect(cancel).toBeVisible();
    await expectToFit(page);
    expect(await maison.lamps()).toEqual({ plafond: true, chevet: true, bande: true });
    await say('Annule la minuterie');
    await expect(page.getByText('Minuterie annulée : Salon.')).toBeVisible();
    await expect(cancel).toHaveCount(0);

    // Un temps mal entendu n'éteint rien.
    await say('Éteins le chevet dans une lame');
    await expect(page.getByRole('alert')).toContainText('lame');
    expect((await maison.read('lumos')).minuteries).toEqual([]);

    await say('Éteins le chevet dans cinq minutes');
    await expect(page.getByText("S'éteint dans 5 min : Lampe de chevet.")).toBeVisible();
    await expect.poll(() => maison.lamps(), { timeout: 10_000 }).toEqual({ plafond: true, chevet: false, bande: true });
});

test('« Parler » depuis n’importe quelle page : la page ouverte suit aussitôt, sans passer par Lumos', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await expect(page.getByRole('button', { name: 'Parler' })).toHaveCount(0);
    await learnVoice(page);
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    // Dès la voix apprise, sur cette page même.
    await say('Allume le salon');
    await expect(page.getByText('Allumé : Plafonnier, Bande LED.')).toBeVisible();
    await expect.poll(async () => (await maison.lamps()).plafond).toBe(true);

    await open(page, 'Robot');
    // La réponse parlait de la page d'avant.
    await expect(page.getByText('Allumé : Plafonnier, Bande LED.')).toHaveCount(0);
    await say('Lance l’aspirateur');
    await expect(page.getByText('Robot aspirateur lancé.')).toBeVisible();
    await expect(page.getByRole('main').getByText('Nettoie')).toBeVisible();
    await expectToFit(page);
    await page.getByRole('button', { name: 'Fermer la réponse' }).click();
    await expect(page.getByText('Robot aspirateur lancé.')).toHaveCount(0);

    // Changer de page en parlant ne coupe pas la phrase.
    await maison.hears('Je m’en vais');
    await page.getByRole('button', { name: 'Parler' }).click();
    await expect(page.getByRole('button', { name: "J'ai fini" })).toBeVisible();
    await page.waitForTimeout(1000);
    await open(page, 'Règles');
    await page.getByRole('button', { name: "J'ai fini" }).click();
    await expect(page.getByText(/Mode absence activé/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Je suis de retour' })).toBeVisible();
    expect((await maison.read('absence')).isActive).toBe(true);

    // Tout en bas, rien de la page ne reste sous le bouton.
    await open(page, 'Capteurs');
    await say('Je suis rentré');
    await expect(page.getByText(/mode absence terminé/)).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const button = await page.getByRole('button', { name: 'Parler' }).boundingBox();
    const last = await page.evaluate(() => {
        const main = document.querySelector('main');
        return main.getBoundingClientRect().bottom - parseFloat(getComputedStyle(main).paddingBottom);
    });
    expect(last).toBeLessThanOrEqual(button.y);
});
