const { test, expect, expectToFit, knowVoice, login, open, lamp, speak } = require('../essai');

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

test('arrêter le ventilateur au bout d’un temps choisi : dans Lumos et dans ce qui est prévu', async ({ page, maison }) => {
    const tourne = async () => (await maison.read('lumos')).prises.find(({ id }) => id === 'ventilateur').isActive;
    await login(page, 'membre@exemple.test');
    await expect(lamp(page, 'Ventilateur')).toContainText("À l'arrêt");
    await expect(minuterie(page, 'Ventilateur')).toHaveCount(0);
    await lamp(page, 'Plafonnier').click();
    await lamp(page, 'Ventilateur').click();
    await expect.poll(tourne).toBe(true);

    await minuterie(page, 'Ventilateur').selectOption('dans 4 h');
    await expect(minuterie(page, 'Ventilateur')).toContainText(/S'éteint dans 3 h \d\d/);
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('lumos.png'), fullPage: true });
    await open(page, 'Règles');
    await expect(page.getByText('Éteindre : Ventilateur')).toBeVisible();
    await open(page, 'Lumos');
    await annuler(page, 'Ventilateur').click();
    await expect(annuler(page, 'Ventilateur')).toHaveCount(0);
    expect(await tourne()).toBe(true);

    await minuterie(page, 'Ventilateur').selectOption('dans 5 min');
    await expect(lamp(page, 'Ventilateur')).toContainText("À l'arrêt", { timeout: 10_000 });
    expect(await tourne()).toBe(false);
    expect((await maison.lamps()).plafond).toBe(true);
    const { events } = await maison.read('journal');
    expect(events.map(({ text, how }) => [text, how])).toEqual([['Éteint : Ventilateur', 'Minuterie de 5 min']]);
});

test('allumer le ventilateur pour un temps, d’un seul geste : il s’arrête à l’heure, même sa carte débranchée', async ({ page, maison }) => {
    const tourne = async () => (await maison.read('lumos')).prises.find(({ id }) => id === 'ventilateur').isActive;
    const pendant = page.getByRole('combobox', { name: 'Allumer pendant : Ventilateur' });
    await login(page, 'membre@exemple.test');
    await expect(pendant).toContainText('Allumer pendant…');
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('allumer-pendant.png'), fullPage: true });
    await pendant.focus();
    await pendant.selectOption('5 min');
    await expect(minuterie(page, 'Ventilateur')).toBeFocused();
    await expect(lamp(page, 'Ventilateur')).toContainText('En marche');
    await expect(lamp(page, 'Ventilateur')).toContainText("À l'arrêt", { timeout: 10_000 });
    expect((await maison.lamps()).plafond).toBe(false);

    // Dix minutes, dix secondes ici : l'API met cinq secondes à voir une carte débranchée.
    await pendant.selectOption('10 min');
    await expect.poll(tourne).toBe(true);
    await maison.plugs(false);
    // Dix secondes après l'heure, la carte coupe seule ; l'API ne l'apprend qu'à son retour.
    await page.waitForTimeout(21_000);
    expect(await tourne()).toBe(true);
    await maison.plugs(true);
    await expect(lamp(page, 'Ventilateur')).toContainText("À l'arrêt", { timeout: 10_000 });
    await expect.poll(async () => (await maison.read('lumos')).minuteries).toEqual([]);
    const { events } = await maison.read('journal');
    // La carte débranchée porte aussi le capteur du salon : son silence est dans le journal.
    expect(events.filter(({ text }) => text.includes('Ventilateur')).map(({ text, how }) => [text, how])).toEqual([
        ["À l'arrêt : Ventilateur", 'Minuterie de 10 min, au retour de sa carte'], ['Éteint : Ventilateur', 'Minuterie de 5 min'],
    ]);
});

test('à la voix : arrêter le ventilateur plus tard, jamais tout de suite, et annuler', async ({ page, maison }) => {
    const tourne = async () => (await maison.read('lumos')).prises.find(({ id }) => id === 'ventilateur').isActive;
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await open(page, 'Lumos');
    const say = async (text) => { await maison.hears(text); await speak(page, 'Parler'); };
    await say('Allume le ventilateur pendant une heure');
    await expect(page.getByText('Allumé pour 1 h : Ventilateur.')).toBeVisible();
    await expect.poll(tourne).toBe(true);
    await expect(annuler(page, 'Ventilateur')).toBeVisible();
    await say('Éteins le ventilateur dans deux heures');
    await expect(page.getByText("S'éteint dans 2 h : Ventilateur.")).toBeVisible();
    await expect(annuler(page, 'Ventilateur')).toBeVisible();
    expect(await tourne()).toBe(true);
    await say('Annule la minuterie du ventilateur');
    await expect(page.getByText('Minuterie annulée : Ventilateur.')).toBeVisible();
    await expect(annuler(page, 'Ventilateur')).toHaveCount(0);
    expect(await tourne()).toBe(true);
});
