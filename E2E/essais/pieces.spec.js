const { test, expect, login, lamp, learnVoice, open, speak } = require('../essai');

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
