const { test, expect, login, lamp } = require('../essai');

test('allumer une lampe, régler la bande LED, éteindre', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    const plafonnier = lamp(page, 'Plafonnier');
    await expect(plafonnier).not.toBeChecked();

    await plafonnier.click();
    // « Allumée » : la carte l'a confirmé ; avant, la page dit « Allumage… ».
    await expect(plafonnier).toContainText('Allumée');
    expect(await maison.lamps()).toEqual({ plafond: true, chevet: false, bande: false });

    await lamp(page, 'Bande LED').click();
    await page.getByRole('slider', { name: 'Intensité : Bande LED' }).fill('25');
    await page.getByLabel('Couleur : Bande LED').fill('#0040ff');
    await expect.poll(async () => (await maison.read('lumos')).lumos.find(({ id }) => id === 'bande'))
        .toMatchObject({ isActive: true, brightness: 25, color: '#0040ff', wanted: null });

    // Relu depuis l'API, pas gardé par la page.
    await page.reload();
    await expect(plafonnier).toContainText('Allumée');
    await expect(page.getByRole('slider', { name: 'Intensité : Bande LED' })).toHaveValue('25');

    await plafonnier.click();
    await expect(plafonnier).toContainText('Éteinte');
    expect(await maison.lamps()).toEqual({ plafond: false, chevet: false, bande: true });
});
