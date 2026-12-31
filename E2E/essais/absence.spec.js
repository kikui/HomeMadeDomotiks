const { test, expect, expectToFit, login, open, lamp } = require('../essai');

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

test('au retour, un résumé de l’absence sur toutes les pages, jusqu’à ce qu’on le ferme', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    await open(page, 'Règles');
    const recap = page.getByRole('region', { name: 'En votre absence' });
    await page.getByRole('button', { name: 'Je pars : tout éteindre' }).click();
    await expect.poll(async () => (await maison.read('journal')).events.filter(({ how }) => how === 'Au départ').length).toBe(2);
    await expect(recap).toBeHidden();
    await page.getByRole('button', { name: 'Je suis de retour' }).click();
    // Relu aussitôt, sans attendre les dix secondes.
    await expect(recap).toContainText('Pendant la dernière absence', { timeout: 4000 });
    await expect(recap).toContainText('Porte verrouillée (au départ).');
    await expect(recap).toContainText("Les ouvertures de la porte ne se disent qu'à un administrateur.");
    await expectToFit(page);

    await open(page, 'Lumos');
    await expect(recap).toBeVisible();
    await expectToFit(page);
    await recap.getByRole('link', { name: 'Voir le journal' }).click();
    await expect(page.getByRole('heading', { name: 'Journal', level: 1 })).toBeVisible();
    await recap.getByRole('button', { name: "Fermer le résumé de l'absence" }).click();
    await expect(recap).toBeHidden();
    // L'application rouverte : la même absence ne revient pas.
    const read = page.waitForResponse((res) => res.url().endsWith('/api/v1/absence'));
    await page.reload();
    expect((await (await read).json()).backAt).not.toBeNull();
    await expect(page.getByRole('heading', { name: 'Journal', level: 1 })).toBeVisible();
    await expect(recap).toBeHidden();
});

// Dans la démo, une minute d'attente passe en une seconde : cinq secondes pour sortir, puis cinq avant la ligne du journal.
test('quelqu’un passe pendant une absence : l’appli prévient sur toutes les pages, sauf pour la pièce de l’animal', async ({ page, maison }) => {
    test.setTimeout(120_000);
    await login(page, 'membre@exemple.test');
    await open(page, 'Règles');
    await page.getByText(/^Prévenir si quelqu'un passe/).click();
    await page.getByRole('checkbox', { name: 'Chambre' }).click();
    await expect(page.getByText('Chambre : ne plus prévenir.')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Chambre' })).not.toBeChecked();
    await expect(page.getByText(/^Prévenir si quelqu'un passe/)).toContainText('sauf Chambre');
    await expectToFit(page);
    expect((await maison.read('alertes')).passages).toEqual({ ignored: [{ card: 'demo', id: 'chambre' }] });

    await page.getByRole('button', { name: 'Je pars : tout éteindre' }).click();
    await expect(page.getByText(/^Activé depuis le/)).toBeVisible();
    await page.waitForTimeout(6000);
    await maison.walks('chambre');
    await maison.walks('salon');
    const onglet = page.getByRole('banner').getByRole('link', { name: /^Capteurs/ });
    await expect(onglet).toContainText('1 alerte', { timeout: 20_000 });
    await onglet.click();
    const alertes = page.getByRole('list', { name: 'Alertes' });
    await expect(alertes).toContainText(/Salon : quelqu'un est là, depuis/);
    await expect(alertes).not.toContainText('Chambre');
    await expectToFit(page);
    await maison.walks('salon');
    await expect(alertes).toContainText(/Salon : quelqu'un est passé, vu la dernière fois il y a/, { timeout: 20_000 });
    await expect.poll(async () => (await maison.read('journal')).events.filter(({ problem }) => problem === 'La maison devait être vide').map(({ text }) => text), { timeout: 20_000 })
        .toEqual(["Quelqu'un vu : Salon"]);
    await page.getByRole('button', { name: "J'ai vu : Salon" }).click();
    await expect(alertes).toHaveCount(0);
    await expect(page.getByText('Noté. Une autre visite préviendra encore.')).toBeVisible();
});
