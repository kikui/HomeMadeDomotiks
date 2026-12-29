const { test, expect, login, open, lamp } = require('../essai');

test('partir en mode absence éteint tout et lance le robot, revenir l’arrête', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    for (const name of ['Plafonnier', 'Lampe de chevet']) {
        await lamp(page, name).click();
        await expect(lamp(page, name)).toContainText('Allumée');
    }

    await open(page, 'Règles');
    await expect(page.getByLabel(/Lancer le robot au départ/)).toBeChecked();
    await page.getByRole('button', { name: 'Je pars : tout éteindre' }).click();
    await expect(page.getByRole('status')).toHaveText('Mode absence activé.');
    await expect(page.getByText(/^Activé depuis le/)).toBeVisible();
    await expect.poll(() => maison.lamps()).toEqual({ plafond: false, chevet: false, bande: false });
    await expect.poll(async () => (await maison.read('robot')).status).toBe('cleaning');
    await open(page, 'Lumos');
    for (const name of ['Plafonnier', 'Lampe de chevet']) await expect(lamp(page, name)).toContainText('Éteinte');

    await open(page, 'Règles');
    await page.getByRole('button', { name: 'Je suis de retour' }).click();
    await expect(page.getByRole('button', { name: 'Je pars : tout éteindre' })).toBeVisible();
    expect((await maison.read('absence')).isActive).toBe(false);
});
