const { test, expect, expectToFit, lamp, login, open } = require('../essai');

// Dans la démo, une douche à 7 h fait dépasser 70 % d'humidité à la salle de bain, chaque jour. La page l'écrit à l'heure du
// navigateur, qui n'est pas celle de cette maison (toujours 14 h) : ne vérifier ici que la forme des heures.
test('les courbes de la page Capteurs montrent les seuils de la pièce et les moments où ils ont été dépassés', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    await open(page, 'Capteurs');
    const temperature = page.getByRole('list', { name: 'Seuils : Température' }).getByRole('listitem');
    const humidite = page.getByRole('list', { name: 'Seuils : Humidité' }).getByRole('listitem');
    // Le salon : aucun seuil dépassé ; sa fenêtre restée ouverte un matin a son essai plus bas.
    await expect(temperature).toHaveText([/Trop froid \(moins de 15,0\s°C\) : jamais/, /Trop chaud \(plus de 28,0\s°C\) : jamais/, /Fenêtre peut-être ouverte/]);
    await expect(humidite).toHaveText([/Trop humide \(plus de 70\s%\) : jamais/]);

    await page.getByRole('button', { name: /^Salle de bain/ }).click();
    await expect(humidite).toHaveText([/Trop humide \(plus de 70\s%\) : 1 fois, \d+\smin, de \d\d:\d\d à \d\d:\d\d/]);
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

// Dans la démo, le déshumidificateur a tourné après chaque douche ; le ventilateur du salon, jamais.
test('les courbes de la page Capteurs montrent quand les prises de la pièce ont tourné, et ce que la mesure est devenue', async ({ page }) => {
    await login(page, 'membre@exemple.test');
    await open(page, 'Capteurs');
    const humidite = page.getByRole('list', { name: 'Prises : Humidité' }).getByRole('listitem');
    await expect(humidite).toHaveText([/Ventilateur en marche : jamais/]);
    const run = page.locator('app-courbe .run');
    await expect(run).toHaveCount(0);

    await page.getByRole('button', { name: /^Salle de bain/ }).click();
    await expect(humidite).toHaveText([/Déshumidificateur en marche : 1 fois, .* de \d\d:\d\d à \d\d:\d\d ; humidité de [78]\d\s% à 6\d\s% pendant ce temps/]);
    await expect(page.getByRole('list', { name: 'Prises : Présence' })).toHaveCount(0);
    // Sous la température et sous l'humidité.
    await expect(run).toHaveCount(2);
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('courbes.png'), fullPage: true });

    // Le doigt sur la courbe, au-dessus de la bande : la prise est dite en marche.
    await run.nth(1).scrollIntoViewIfNeeded();
    const box = await run.nth(1).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y - 60);
    await expect(page.getByRole('heading', { name: /^Humidité/ })).toContainText('Déshumidificateur en marche');
    await expectToFit(page);

    await page.getByRole('button', { name: '7 jours' }).click();
    await expect(humidite).toHaveText([/: 7 fois, .* en tout ; la dernière de /]);
    await expectToFit(page);
    await page.getByText('Voir les chiffres').click();
    await expect(page.getByRole('columnheader', { name: 'Déshumidificateur' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'En marche' }).first()).toBeAttached();
    await expectToFit(page);

    // Allumé à l'instant, à la main : déjà là en revenant sur la page.
    await open(page, 'Lumos');
    await lamp(page, 'Ventilateur').click();
    await expect(page.getByText(/^À la main/)).toBeVisible();
    await open(page, 'Capteurs');
    await expect(humidite).toHaveText([/Ventilateur en marche : 1 fois, .* en ce moment, depuis \d\d:\d\d/]);
    await expect(run).toHaveCount(2);
    await expectToFit(page);
});

test('les courbes de la page Capteurs disent le plus bas, le plus haut et les trous de mesure, comme l\'API', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    await open(page, 'Capteurs');
    await page.getByRole('button', { name: /^Salle de bain/ }).click();
    const humidite = page.getByRole('list', { name: 'Mesures : Humidité' }).getByRole('listitem');
    await expect(humidite).toHaveText([/Le plus bas : \d+\s% à \d\d:\d\d/, /Le plus haut : \d+\s% à \d\d:\d\d/, /Sans mesure : jamais/]);
    await expect(page.getByRole('list', { name: 'Mesures : Présence' }).getByRole('listitem')).toHaveText([/Sans mesure : jamais/]);
    await expectToFit(page);

    // La semaine : la douche la plus humide, que les moyennes de la courbe lissent.
    await page.getByRole('button', { name: '7 jours' }).click();
    const { points, extremes } = await maison.read('capteurs/demo/salle-de-bain/history?period=week');
    const { max } = extremes.humidity;
    expect(max.value).toBeGreaterThan(Math.max(...points.map(({ humidity }) => humidity)));
    await expect(humidite.nth(1)).toHaveText(new RegExp(`Le plus haut : ${Math.round(max.value)}\\s%, \\S+ \\d\\d:\\d\\d`));
    await expect(page.getByRole('heading', { name: /^Humidité/ })).toContainText('moyennes de 30');
    await expectToFit(page);

    // Une carte muette deux heures la nuit : la démo n'en a pas, la réponse de l'API est changée en route.
    await page.route('**/history?period=day', async (route) => {
        const response = await route.fetch();
        const history = await response.json();
        const at = (hours) => new Date(Date.parse(history.to) - hours * 3_600_000).toISOString();
        const gap = { from: at(10), to: at(8) };
        history.points = history.points.filter((point) => point.at < gap.from || point.at >= gap.to);
        for (const one of Object.values(history.extremes)) one.gaps = [gap];
        await route.fulfill({ response, json: history });
    });
    await page.getByRole('button', { name: '24 heures' }).click();
    await expect(humidite.nth(2)).toHaveText(/Sans mesure : 1 fois, 2\sh, de \d\d:\d\d à \d\d:\d\d/);
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('extremes.png'), fullPage: true });
});

// Dans la démo, la fenêtre du salon est restée ouverte trois quarts d'heure le dernier matin : la maison l'a retenue, de la chute à la remontée d'un degré.
// Puis une seconde s'ouvre pendant l'essai : la chute se voit sur trente secondes, prévient dix secondes après.
test('la courbe de température de la page Capteurs montre les moments où une fenêtre a semblé ouverte, de la chute à la remontée', async ({ page, maison }) => {
    test.setTimeout(150_000);
    await login(page, 'membre@exemple.test');
    await open(page, 'Capteurs');
    const fenetre = page.getByRole('list', { name: 'Seuils : Température' }).getByRole('listitem').filter({ hasText: 'Fenêtre peut-être ouverte' });
    const band = page.locator('app-courbe .window');
    await expect(fenetre).toHaveText(/Fenêtre peut-être ouverte \(chute de 3,0\s°C en 30 min\) : 1 fois, 5\d\smin, de \d\d:\d\d à \d\d:\d\d ; température tombée de \d\d,\d\s°C à \d\d,\d\s°C$/);
    await expect(band).toHaveCount(1);
    // Ce que l'API en dit : le moment retenu tombe sur le creux de la courbe.
    const { drops, points } = await maison.read('capteurs/demo/salon/history');
    expect(drops).toHaveLength(1);
    const [{ from, to, high, low, isNow }] = drops;
    const lowest = points.reduce((a, b) => (b.temperature < a.temperature ? b : a));
    expect(lowest.at > from && lowest.at < to, `${lowest.at} entre ${from} et ${to}`).toBe(true);
    expect(Math.abs(lowest.temperature - low)).toBeLessThanOrEqual(0.2);
    expect(high - low).toBeGreaterThanOrEqual(3);
    expect(isNow).toBe(false);

    // Le doigt sur la bande : la température seule en parle.
    await band.scrollIntoViewIfNeeded();
    const box = await band.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByRole('heading', { name: /^Température/ })).toContainText(/\d\d,\d\s°C · \d\d:\d\d · fenêtre peut-être ouverte/);
    await expect(page.getByRole('heading', { name: /^Humidité/ })).not.toContainText('fenêtre');
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('fenetre-courbe.png'), fullPage: true });

    // La chambre : jamais, et rien sur sa courbe.
    await page.getByRole('button', { name: /^Chambre/ }).click();
    await expect(fenetre).toHaveText(/Fenêtre peut-être ouverte \(chute de 3,0\s°C en 30 min\) : jamais$/);
    await expect(band).toHaveCount(0);

    // La semaine : au même instant, avec le jour, et dans le tableau.
    await page.getByRole('button', { name: /^Salon/ }).click();
    await page.getByRole('button', { name: '7 jours' }).click();
    await expect(fenetre).toHaveText(/: 1 fois, 5\d\smin, de \S+ \d\d:\d\d à \S+ \d\d:\d\d ; température tombée de \d\d,\d\s°C à \d\d,\d\s°C$/);
    await expect(band).toHaveCount(1);
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('fenetre-semaine.png'), fullPage: true });
    await page.getByText('Voir les chiffres').click();
    await expect(page.getByRole('columnheader', { name: 'Fenêtre' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Peut-être ouverte' }).first()).toBeAttached();
    await expectToFit(page);

    // Une fenêtre s'ouvre maintenant : rien sur la courbe avant l'alerte, puis « en ce moment ». L'historique se relit chaque minute, ou en revenant sur la page.
    const alertes = page.getByRole('list', { name: 'Alertes' });
    const revenir = async () => {
        await open(page, 'Lumos');
        await open(page, 'Capteurs');
    };
    // Plus que ce que le salon de la démo peut atteindre seul (21,5 °C, selon le jour).
    await maison.feels('salon', { temperature: 22 });
    await page.waitForTimeout(4000);
    await maison.feels('salon', { temperature: 16.8 });
    await expect(alertes).toContainText(/Salon : fenêtre peut-être ouverte/, { timeout: 60_000 });
    await revenir();
    await expect(fenetre).toHaveText(/: 2 fois, .* en tout ; la dernière en ce moment, depuis \d\d:\d\d ; température tombée de 22,0\s°C à 16,8\s°C$/);
    await expect(band).toHaveCount(2);
    await expectToFit(page);

    // Refermée : la température remonte, le moment est fini et reste sur la courbe.
    await maison.feels('salon', { temperature: 18 });
    await expect(alertes).toHaveCount(0, { timeout: 30_000 });
    await revenir();
    await expect(fenetre).toHaveText(/: 2 fois, .* en tout ; la dernière de \d\d:\d\d à \d\d:\d\d ; température tombée de 22,0\s°C à 16,8\s°C$/);
    await expect(band).toHaveCount(2);
    const apres = (await maison.read('capteurs/demo/salon/history?period=week')).drops;
    expect(apres.map((drop) => [drop.high, drop.low, drop.isNow])).toEqual([[high, low, false], [22, 16.8, false]]);
    expect(Date.parse(apres[1].to) - Date.parse(apres[1].from)).toBeGreaterThanOrEqual(10_000);
});
