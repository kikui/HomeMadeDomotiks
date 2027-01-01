const { test, expect, expectToFit, lamp, knowVoice, lendVoice, login, open, speak } = require('../essai');
const { zone } = require('../heure');

// Dans la démo, une minute d'alerte passe en une seconde : 30 secondes d'attente au lieu de 30 minutes.
test('un seuil réglé dans la page Capteurs prévient sur toutes les pages, et à la voix, puis l’alerte s’en va avec lui', async ({ page, maison }) => {
    test.setTimeout(120_000);
    await login(page, 'membre@exemple.test');
    await knowVoice(page, maison, 'membre@exemple.test');
    await open(page, 'Capteurs');
    await expect(page.getByRole('list', { name: 'Alertes' })).toHaveCount(0);
    await page.getByText(/^Prévenir/).click();
    await page.getByRole('spinbutton', { name: /Trop chaud/ }).fill('14');
    await expect(page.getByText('« Trop froid » doit être plus bas que « trop chaud ».')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
    await expectToFit(page);
    // Il fait de 18 à 22 °C dans le salon de la démo.
    await page.getByRole('spinbutton', { name: /Trop chaud/ }).fill('15.5');
    await page.getByRole('spinbutton', { name: /Trop humide/ }).fill('25');
    await expectToFit(page);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByText('Alertes enregistrées : Salon.')).toBeVisible();
    expect((await maison.read('alertes')).seuils.find(({ id }) => id === 'salon')).toMatchObject({ minTemperature: 15, maxTemperature: 15.5, maxHumidity: 25 });

    await open(page, 'Lumos');
    await expect(page.getByRole('banner').getByRole('link', { name: /Capteurs 2 alertes/ })).toBeVisible({ timeout: 60_000 });
    await maison.hears('Est-ce qu’une pièce est trop chaude ?');
    await speak(page, 'Parler');
    await expect(page.getByText(/Oui, 1 alerte\. Salon : trop chaud depuis \d+ h[^(]* \([\d,]+\s°C, 15,5\s°C au plus\)\. Et 1 autre alerte : Salon : trop humide/)).toBeVisible();
    await open(page, 'Capteurs');
    await expect(page.getByRole('list', { name: 'Alertes' })).toContainText(/Salon : trop chaud \([\d,]+\s°C, 15,5\s°C au plus\), depuis/);
    await expect(page.getByRole('button', { name: /^Salon/ })).toContainText('trop chaud');
    await expect(page.getByRole('list', { name: 'Alertes' })).toContainText(/Salon : trop humide \(\d+\s%, 25\s% au plus\), depuis/);
    await expect(page.getByRole('button', { name: /^Salon/ })).toContainText('trop humide');
    expect((await maison.read('journal')).events.map(({ text }) => text).sort()).toEqual(['Salon : trop chaud', 'Salon : trop humide']);

    await page.getByText(/^Prévenir/).click();
    await expectToFit(page);
    await page.getByRole('checkbox', { name: /Trop chaud/ }).uncheck();
    await page.getByRole('checkbox', { name: /Trop humide/ }).uncheck();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByRole('list', { name: 'Alertes' })).toHaveCount(0);
    await expect(page.getByRole('banner').getByRole('link', { name: 'Capteurs', exact: true })).toBeVisible();
});

// La chute se voit sur trente secondes, et prévient dix secondes après.
test('une pièce qui se refroidit d’un coup prévient, et à la voix, jusqu’à ce que la température remonte', async ({ page, maison }) => {
    test.setTimeout(120_000);
    await login(page, 'membre@exemple.test');
    await knowVoice(page, maison, 'membre@exemple.test');
    await maison.hears('Est-ce qu’une fenêtre est ouverte ?');
    await speak(page, 'Parler');
    await expect(page.getByText(/Je ne vois pas les fenêtres, mais aucune pièce ne s'est refroidie d'un coup\./)).toBeVisible();
    await open(page, 'Capteurs');
    // Plus que ce que le salon de la démo peut atteindre seul (21,5 °C, selon le jour) : la chute part bien de là.
    await maison.feels('salon', { temperature: 22 });
    await page.waitForTimeout(4000);
    await maison.feels('salon', { temperature: 16.8 });
    const alertes = page.getByRole('list', { name: 'Alertes' });
    await expect(alertes).toContainText(/Salon : fenêtre peut-être ouverte \(de 22\s°C à 16,8\s°C\), depuis/, { timeout: 60_000 });
    await expect(page.getByRole('button', { name: /^Salon/ })).toContainText('fenêtre peut-être ouverte');
    await expect(page.getByRole('banner').getByRole('link', { name: /Capteurs 1 alerte/ })).toBeVisible();
    await speak(page, 'Parler');
    await expect(page.getByText(/Peut-être : 1 alerte\. Salon : fenêtre peut-être ouverte depuis \d+ h[^(]* \(de 22\s°C à 16,8\s°C\)\.$/)).toBeVisible();
    await maison.hears('Est-ce que la fenêtre du salon est ouverte ?');
    await speak(page, 'Parler');
    await expect(page.getByText(/Peut-être\. Salon : la température a chuté à partir de \d+ h[^(]* \(de 22\s°C à 16,8\s°C\) et n'est pas remontée\.$/)).toBeVisible();
    await maison.hears('Est-ce que la fenêtre de la chambre est fermée ?');
    await speak(page, 'Parler');
    await expect(page.getByText(/Je ne vois pas les fenêtres, seulement la température\. Chambre : .* Ailleurs : Salon : fenêtre peut-être ouverte depuis/)).toBeVisible();
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('fenetre-voix.png') });
    await page.getByText(/^Prévenir/).click();
    await expect(page.getByRole('spinbutton', { name: /^Fenêtre ouverte/ })).toHaveValue('3');
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('fenetre.png'), fullPage: true });

    await maison.feels('salon', { temperature: 18 });
    await expect(alertes).toHaveCount(0, { timeout: 30_000 });
    expect((await maison.read('journal')).events.map(({ text }) => text)).toEqual(['Salon : la température remonte', 'Salon : fenêtre peut-être ouverte']);
});

// Dix secondes de silence au lieu de dix minutes.
test('une carte débranchée prévient sur toutes les pages, avec ses lampes, jusqu’à son retour', async ({ page, maison }) => {
    test.setTimeout(120_000);
    await login(page, 'membre@exemple.test');
    await open(page, 'Robot');
    await maison.plugs(false);
    const onglet = page.getByRole('banner').getByRole('link', { name: /^Lumos/ });
    await expect(onglet).toContainText('1 alerte', { timeout: 60_000 });
    await onglet.click();
    const alertes = page.getByRole('list', { name: 'Alertes' });
    await expect(alertes).toContainText(/Carte «\sdemo\s» : ne répond plus, depuis/);
    await expect(alertes).toContainText('Injoignables : Plafonnier (Salon), Lampe de chevet (Chambre), Bande LED (Salon), Ventilateur (Salon), Déshumidificateur (Salle de bain).');
    await expectToFit(page);
    await page.getByRole('button', { name: /^Oublier/ }).click();
    await expect(page.getByText(/ses lampes quitteront cette page/)).toBeVisible();
    await expectToFit(page);
    await page.getByRole('button', { name: 'Annuler' }).click();

    await maison.plugs(true);
    await expect(alertes).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByRole('banner').getByRole('link', { name: 'Lumos', exact: true })).toBeVisible();
    await expect(lamp(page, 'Plafonnier')).toBeEnabled();
    const lignes = (await maison.read('journal')).events.map(({ text }) => text).filter((text) => text.startsWith('Carte'));
    expect(lignes).toEqual(['Carte « demo » : répond à nouveau', 'Carte « demo » : ne répond plus']);
});

// Deux secondes pour un robot bloqué, dix pour une serrure muette.
test('le robot bloqué et la serrure muette préviennent sur toutes les pages, et à la voix, jusqu’à leur retour', async ({ page, maison }) => {
    test.setTimeout(120_000);
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await open(page, 'Lumos');
    await maison.blocks('brosse coincée');
    await maison.mutes(true);
    const onglet = (name) => page.getByRole('banner').getByRole('link', { name });
    await expect(onglet(/^Robot/)).toContainText('1 alerte', { timeout: 60_000 });
    await expect(onglet(/^Porte/)).toContainText('1 alerte', { timeout: 60_000 });
    await expectToFit(page);
    await maison.hears('Est-ce que tout va bien ?');
    await speak(page, 'Parler');
    await expect(page.getByText(/Non, 2 alertes\. Serrure : ne répond plus depuis \d+ h[^.]*\. Robot aspirateur : bloqué depuis \d+ h[^.]* \(brosse coincée\)\.$/)).toBeVisible();

    // Un seul appareil, demandé par son nom.
    await maison.hears('Est-ce que le robot est bloqué ?');
    await speak(page, 'Parler');
    await expect(page.getByText(/Oui, le robot aspirateur est bloqué depuis \d+ h[^.]* \(brosse coincée\)\. Et 1 autre alerte : Serrure : ne répond plus depuis \d+ h[^.]*\.$/)).toBeVisible();
    await expectToFit(page);
    await maison.hears('Est-ce que la serrure répond ?');
    await speak(page, 'Parler');
    await expect(page.getByText(/Non, la serrure ne répond plus depuis \d+ h/)).toBeVisible();
    // Un constat n'est pas une question.
    await maison.hears('Le robot est bloqué');
    await speak(page, 'Parler');
    await expect(page.getByRole('alert')).toContainText('est-ce que le robot est bloqué');

    const alertes = page.getByRole('list', { name: 'Alertes' });
    await onglet(/^Porte/).click();
    await expect(alertes).toContainText(/Serrure : ne répond plus, depuis/);
    await expectToFit(page);
    await maison.mutes(false);
    await expect(alertes).toHaveCount(0, { timeout: 30_000 });
    await onglet(/^Robot/).click();
    await expect(alertes).toContainText(/Robot aspirateur : bloqué \(brosse coincée\), depuis/);
    await expectToFit(page);
    await maison.blocks(null);
    await expect(alertes).toHaveCount(0, { timeout: 30_000 });
    for (const name of ['Robot', 'Porte']) await expect(page.getByRole('banner').getByRole('link', { name, exact: true })).toBeVisible();
    const lignes = (await maison.read('journal')).events.map(({ text }) => text).filter((text) => /^(?:Robot aspirateur|Serrure) : /.test(text));
    expect(lignes).toEqual(['Robot aspirateur : débloqué', 'Serrure : répond à nouveau', 'Serrure : ne répond plus', 'Robot aspirateur : bloqué']);
});

// Une heure de prise en une minute.
test('une prise oubliée prévient sur toutes les pages au bout de la durée réglée, et à la voix, sans s’arrêter', async ({ page, maison }) => {
    test.setTimeout(180_000);
    const ventilateur = async () => (await maison.read('lumos')).prises.find(({ id }) => id === 'ventilateur').isActive;
    await login(page, 'membre@exemple.test');
    await knowVoice(page, maison, 'membre@exemple.test');
    await open(page, 'Lumos');
    await lamp(page, 'Ventilateur').click();
    await expect(lamp(page, 'Ventilateur')).toContainText('En marche');
    await page.getByText(/^Prises oubliées/).click();
    await expect(page.getByText('prévenir après 6 h')).toBeVisible();
    const heures = page.getByRole('spinbutton', { name: /Prévenir après/ });
    await heures.fill('0');
    await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
    await heures.fill('1');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByText('Durée enregistrée.')).toBeVisible();
    await expect(page.getByText('prévenir après 1 h')).toBeVisible();
    expect((await maison.read('alertes')).prises).toEqual({ hours: 1 });
    await expectToFit(page);

    await open(page, 'Robot');
    const onglet = page.getByRole('banner').getByRole('link', { name: /^Lumos/ });
    await expect(onglet).toContainText('1 alerte', { timeout: 100_000 });
    expect(await ventilateur()).toBe(true);
    await maison.hears('Est-ce que tout va bien ?');
    await speak(page, 'Parler');
    await expect(page.getByText(/Non, 1 alerte\. Ventilateur \(Salon\) : toujours en marche depuis \d+ h[^(]* \(à la main\)\.$/)).toBeVisible();
    await onglet.click();
    const alertes = page.getByRole('list', { name: 'Alertes' });
    await expect(alertes).toContainText('Ventilateur (Salon) : toujours en marche (à la main), depuis');
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('oubli.png'), fullPage: true });

    await lamp(page, 'Ventilateur').click();
    await expect(alertes).toHaveCount(0, { timeout: 30_000 });
    expect(await ventilateur()).toBe(false);
    const lignes = (await maison.read('journal')).events.map(({ text }) => text);
    expect(lignes).toEqual(["Ventilateur (Salon) : à l'arrêt", 'Ventilateur (Salon) : toujours en marche']);
});

test.describe('à voix haute', () => {
    // La nuit, l'application se tait : l'appareil est à l'heure de la maison.
    test.use({ timezoneId: zone });

    test('une alerte qui arrive se dit une seule fois, sur toutes les pages, tant que la case est cochée', async ({ page, maison }) => {
        test.setTimeout(120_000);
        await page.addInitScript(lendVoice);
        await login(page, 'membre@exemple.test');
        await open(page, 'Capteurs');
        const said = () => page.evaluate(() => window.essaiDit.splice(0));
        const box = page.getByLabel('Dire les nouvelles alertes à voix haute');
        await expect(box).not.toBeChecked();
        await box.check();
        expect(await said()).toEqual(['Je dirai les alertes à voix haute.']);
        await expectToFit(page);
        await page.screenshot({ path: test.info().outputPath('alertes-voix-haute.png'), fullPage: true });

        await page.reload();
        await expect(box).toBeChecked();
        await open(page, 'Lumos');
        const onglet = (name) => page.getByRole('banner').getByRole('link', { name });
        await maison.blocks('brosse coincée');
        await expect(onglet(/^Robot/)).toContainText('1 alerte', { timeout: 60_000 });
        await expect.poll(said).toEqual(['Nouvelle alerte.', 'Robot aspirateur, bloqué, brosse coincée.']);

        // Rouverte, puis relue plusieurs fois : la même alerte ne se redit pas, la suivante si.
        await page.reload();
        await expect(onglet(/^Robot/)).toContainText('1 alerte');
        await maison.mutes(true);
        await expect(onglet(/^Porte/)).toContainText('1 alerte', { timeout: 60_000 });
        await expect.poll(said).toEqual(['Nouvelle alerte.', 'Serrure, ne répond plus.']);

        await open(page, 'Capteurs');
        await box.uncheck();
        await maison.plugs(false);
        await expect(onglet(/^Lumos/)).toContainText('1 alerte', { timeout: 60_000 });
        expect(await said()).toEqual([]);
    });
});
