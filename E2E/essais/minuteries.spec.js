const { test, expect, expectToFit, login, lamp } = require('../essai');

// Dans la démo, une minute de minuterie passe en une seconde.
const minuterie = (page, name) => page.getByRole('combobox', { name: `Minuterie : ${name}` });
const annuler = (page, name) => page.getByRole('button', { name: `Annuler la minuterie : ${name}` });

test('éteindre une lampe puis toute une pièce au bout d’un temps choisi, et annuler', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    await lamp(page, 'Lampe de chevet').click();
    await page.getByRole('button', { name: 'Tout allumer : Salon' }).click();
    await expect.poll(() => maison.lamps()).toEqual({ plafond: true, chevet: true, bande: true });

    await minuterie(page, 'Plafonnier').selectOption('dans 4 h');
    await expect(minuterie(page, 'Plafonnier')).toContainText(/S'éteint dans 3 h \d\d/);
    await expectToFit(page);
    await annuler(page, 'Plafonnier').click();
    await expect(annuler(page, 'Plafonnier')).toHaveCount(0);
    await expect(minuterie(page, 'Plafonnier')).toBeFocused();
    expect((await maison.read('lumos')).minuteries).toEqual([]);

    await minuterie(page, 'Lampe de chevet').selectOption('dans 5 min');
    await expect(lamp(page, 'Lampe de chevet')).toContainText('Éteinte', { timeout: 10_000 });
    expect(await maison.lamps()).toEqual({ plafond: true, chevet: false, bande: true });

    await minuterie(page, 'toute la pièce Salon').selectOption('dans 5 min');
    await expect(annuler(page, 'toute la pièce Salon')).toBeVisible();
    await expect.poll(() => maison.lamps(), { timeout: 10_000 }).toEqual({ plafond: false, chevet: false, bande: false });
    const { events } = await maison.read('journal');
    expect(events.map(({ text, how }) => [text, how])).toEqual([
        ['Éteint : Plafonnier, Bande LED', 'Minuterie de 5 min'], ['Éteint : Lampe de chevet', 'Minuterie de 5 min'],
    ]);
});
