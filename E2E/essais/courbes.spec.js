const { test, expect, expectToFit, login, open } = require('../essai');

// Dans la démo, une douche à 7 h fait dépasser 70 % d'humidité à la salle de bain, chaque jour. La page l'écrit à l'heure du
// navigateur, qui n'est pas celle de cette maison (toujours 14 h) : ne vérifier ici que la forme des heures.
test('les courbes de la page Capteurs montrent les seuils de la pièce et les moments où ils ont été dépassés', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    await open(page, 'Capteurs');
    const temperature = page.getByRole('list', { name: 'Seuils : Température' }).getByRole('listitem');
    const humidite = page.getByRole('list', { name: 'Seuils : Humidité' }).getByRole('listitem');
    // Le salon : rien d'anormal.
    await expect(temperature).toHaveText([/Trop froid \(moins de 15,0\s°C\) : jamais/, /Trop chaud \(plus de 28,0\s°C\) : jamais/]);
    await expect(humidite).toHaveText([/Trop humide \(plus de 70\s%\) : jamais/]);

    await page.getByRole('button', { name: /^Salle de bain/ }).click();
    await expect(humidite).toHaveText([/Trop humide \(plus de 70\s%\) : 1 fois, \d+ min, de \d\d:\d\d à \d\d:\d\d/]);
    await expectToFit(page);

    // Le doigt sur le moment dépassé : la valeur, l'heure et ce qui n'allait pas.
    const over = page.locator('app-courbe .over');
    await expect(over).toHaveCount(1);
    await over.scrollIntoViewIfNeeded();
    const box = await over.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByRole('heading', { name: /^Humidité/ })).toContainText(/\d+\s% · \d\d:\d\d · trop humide/);

    await page.getByRole('button', { name: '7 jours' }).click();
    await expect(humidite).toHaveText([/: 7 fois, .* en tout ; la dernière de \S+ \d\d:\d\d à \S+ \d\d:\d\d/]);
    await expectToFit(page);

    // Un seuil changé se voit aussitôt sur la courbe.
    await page.getByRole('button', { name: '24 heures' }).click();
    await page.getByText(/^Prévenir/).click();
    await page.getByRole('spinbutton', { name: /Trop chaud/ }).fill('16');
    await page.getByRole('checkbox', { name: /Trop humide/ }).uncheck();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(temperature.nth(1)).toHaveText(/Trop chaud \(plus de 16,0\s°C\) : 1 fois, .*en ce moment, depuis le début de la période/);
    await expect(humidite).toHaveCount(0);
    await expectToFit(page);
    expect((await maison.read('alertes')).seuils.find(({ id }) => id === 'salle-de-bain')).toMatchObject({ maxTemperature: 16, maxHumidity: null });
});
