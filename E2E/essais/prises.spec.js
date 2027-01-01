const { test, expect, expectToFit, login, knowVoice, open, lamp, speak } = require('../essai');

const isOn = async (maison, id = 'ventilateur') => (await maison.read('lumos')).prises.find((prise) => prise.id === id).isActive;

test('allumer et éteindre le ventilateur depuis Lumos, sans toucher aux lampes', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    const ventilateur = lamp(page, 'Ventilateur');
    await expect(ventilateur).toContainText("À l'arrêt");
    await page.getByRole('button', { name: 'Tout allumer : Salon' }).click();
    await expect(lamp(page, 'Plafonnier')).toContainText('Allumée');
    expect(await isOn(maison)).toBe(false);

    await ventilateur.click();
    await expect(ventilateur).toContainText('En marche');
    expect(await isOn(maison)).toBe(true);
    await expect(ventilateur).toContainText('À la main, depuis');
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('lumos.png'), fullPage: true });
    await ventilateur.click();
    await expect(ventilateur).toContainText("À l'arrêt");
    expect(await isOn(maison)).toBe(false);
});

test('une règle lance le ventilateur au salon trop chaud, l’arrête ensuite, et se tait en mode absence', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    await open(page, 'Règles');
    await expect(page.getByRole('heading', { name: 'Salle de bain : trop humide → Déshumidificateur' })).toBeVisible();
    await page.getByRole('button', { name: 'Nouvelle règle de prise' }).click();
    await page.getByRole('combobox', { name: 'Pièce', exact: true }).selectOption('Salon');
    await page.getByLabel(/^Au-dessus de/).fill('27');
    await expect(page.getByText("S'allume au-dessus de 27 °C, s'éteint à 26 °C.")).toBeVisible();
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('formulaire.png'), fullPage: true });
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByRole('heading', { name: 'Salon : trop chaud → Ventilateur' })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('regles.png'), fullPage: true });

    // Dans la démo, une minute passe en une seconde.
    await maison.feels('salon', { temperature: 29 });
    await expect.poll(() => isOn(maison)).toBe(true);
    await maison.feels('salon', { temperature: 22 });
    await expect.poll(() => isOn(maison)).toBe(false);
    await maison.feels('salon', { temperature: 29 });
    await expect.poll(() => isOn(maison)).toBe(true);

    await page.getByRole('button', { name: 'Je pars : tout éteindre' }).click();
    await expect.poll(() => isOn(maison)).toBe(false);
    // Plusieurs fois le temps qu'il faut à la règle.
    await page.waitForTimeout(3000);
    expect(await isOn(maison)).toBe(false);
    await page.getByRole('link', { name: 'Journal de la maison' }).click();
    await expect(page.getByText('Allumé : Ventilateur')).toHaveCount(2);
    await expect(page.getByText(/Règle : trop chaud \(Salon, 29 °C\)/).first()).toBeVisible();
    await expect(page.getByText('Au départ').first()).toBeVisible();
});

test('Lumos dit pourquoi une prise tourne : trop humide, dans quelle pièce et depuis quand', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    const deshumidificateur = lamp(page, 'Déshumidificateur');
    await expect(deshumidificateur).toContainText("À l'arrêt");
    await expect(deshumidificateur).not.toContainText('depuis');
    await maison.feels('salle-de-bain', { humidity: 85 });
    // Dans la démo, une minute passe en une seconde.
    await expect(deshumidificateur).toContainText(/Trop humide, salle de bain, depuis \d+\smin/, { timeout: 15_000 });
    await expect(deshumidificateur).toHaveAccessibleDescription(/^Trop humide, salle de bain, depuis/);
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('pourquoi.png'), fullPage: true });
    await maison.feels('salle-de-bain', { humidity: 45 });
    await expect(deshumidificateur).toContainText("À l'arrêt");
    await expect(deshumidificateur).not.toContainText('depuis');
});

test('à la voix : pourquoi une prise tourne, comme dans Lumos, sans rien allumer ni éteindre', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    await say('Est-ce que le déshumidificateur est allumé ?');
    await expect(page.getByText("Non, à l'arrêt : Déshumidificateur.")).toBeVisible();
    expect(await isOn(maison, 'deshumidificateur')).toBe(false);

    await maison.feels('salle-de-bain', { humidity: 85 });
    await expect(lamp(page, 'Déshumidificateur')).toContainText(/Trop humide, salle de bain, depuis \d+\smin/, { timeout: 15_000 });
    await say('Pourquoi le déshumidificateur tourne ?');
    await expect(page.getByText(/Déshumidificateur : trop humide, salle de bain, depuis \d+ (min|h)/)).toBeVisible();
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('voix.png') });
    await say('Est-ce que le déshumidificateur est éteint ?');
    await expect(page.getByText(/Non, en marche\. Déshumidificateur : trop humide, salle de bain, depuis/)).toBeVisible();
    expect(await isOn(maison, 'deshumidificateur')).toBe(true);
    // Aucune lampe allumée, mais tout n'est pas éteint.
    await say('Est-ce que tout est éteint ?');
    await expect(page.getByText('Non, aucune lampe allumée, mais en marche : Déshumidificateur (Salle de bain).')).toBeVisible();
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('tout-eteint.png') });
    expect(await maison.lamps()).toEqual({ plafond: false, chevet: false, bande: false });
    expect(await isOn(maison, 'deshumidificateur')).toBe(true);
    // Un constat n'est pas une question.
    await say('Le ventilateur tourne');
    await expect(page.getByRole('alert')).toContainText('est-ce que le ventilateur est allumé');
    expect(await isOn(maison)).toBe(false);
});
