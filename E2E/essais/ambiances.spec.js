const { test, expect, login, open, lamp } = require('../essai');

test('lancer une ambiance, puis une autre', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    // Une lampe que « Soirée film » doit éteindre.
    await lamp(page, 'Plafonnier').click();
    await expect(lamp(page, 'Plafonnier')).toContainText('Allumée');

    await open(page, 'Ambiances');
    await page.getByRole('button', { name: 'Lancer : Soirée film' }).click();
    await expect(page.getByRole('status')).toHaveText('« Soirée film » est lancée.');
    await open(page, 'Lumos');
    await expect(lamp(page, 'Plafonnier')).toContainText('Éteinte');
    await expect(lamp(page, 'Bande LED')).toContainText('Allumée');
    await expect(page.getByRole('slider', { name: 'Intensité : Bande LED' })).toHaveValue('20');
    await expect(page.getByLabel('Couleur : Bande LED')).toHaveValue('#5a2ca0');
    expect(await maison.lamps()).toEqual({ plafond: false, chevet: false, bande: true });

    await open(page, 'Ambiances');
    await page.getByRole('button', { name: 'Lancer : Bonne nuit' }).click();
    await expect(page.getByRole('status')).toHaveText('« Bonne nuit » est lancée. La porte est verrouillée.');
    await expect.poll(() => maison.lamps()).toEqual({ plafond: false, chevet: false, bande: false });
});
