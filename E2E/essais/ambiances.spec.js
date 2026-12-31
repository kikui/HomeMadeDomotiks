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

test('« Bonne nuit » arrête le ventilateur, pas le déshumidificateur ; une ambiance neuve peut le faire aussi', async ({ page, maison }) => {
    const plugs = async () => Object.fromEntries((await maison.read('lumos')).prises.map(({ id, isActive }) => [id, isActive]));
    const both = async () => {
        await open(page, 'Lumos');
        for (const name of ['Ventilateur', 'Déshumidificateur']) await lamp(page, name).click();
        await expect.poll(plugs).toEqual({ ventilateur: true, deshumidificateur: true });
    };
    await login(page, 'membre@exemple.test');
    await both();
    await open(page, 'Ambiances');
    await page.getByRole('button', { name: 'Lancer : Bonne nuit' }).click();
    await expect.poll(plugs).toEqual({ ventilateur: false, deshumidificateur: true });

    await page.getByRole('button', { name: 'Nouvelle ambiance' }).click();
    await page.getByRole('textbox', { name: 'Nom' }).fill('Silence');
    for (const name of ['Plafonnier', 'Lampe de chevet', 'Bande LED']) await page.getByRole('checkbox', { name: `Régler : ${name}` }).uncheck();
    await page.getByRole('checkbox', { name: 'Éteindre : Déshumidificateur' }).check();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByText('Éteint : Déshumidificateur', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Lancer : Silence' }).click();
    await expect.poll(plugs).toEqual({ ventilateur: false, deshumidificateur: false });
});
