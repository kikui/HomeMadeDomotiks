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
