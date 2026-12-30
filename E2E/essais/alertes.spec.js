const { test, expect, expectToFit, login, open } = require('../essai');

// Dans la démo, une minute d'alerte passe en une seconde : 30 secondes d'attente au lieu de 30 minutes.
test('un seuil réglé dans la page Capteurs prévient sur toutes les pages, puis l’alerte s’en va avec lui', async ({ page, maison }) => {
    test.setTimeout(120_000);
    await login(page, 'membre@exemple.test');
    await open(page, 'Capteurs');
    await expect(page.getByRole('list', { name: 'Alertes' })).toHaveCount(0);
    await page.getByText(/^Prévenir/).click();
    await page.getByRole('spinbutton', { name: /Trop humide/ }).fill('25');
    await expectToFit(page);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByText('Alertes enregistrées : Salon.')).toBeVisible();
    expect((await maison.read('alertes')).seuils.find(({ id }) => id === 'salon')).toMatchObject({ minTemperature: 15, maxHumidity: 25 });

    await open(page, 'Lumos');
    await expect(page.getByRole('banner').getByRole('link', { name: /Capteurs 1 alerte/ })).toBeVisible({ timeout: 60_000 });
    await open(page, 'Capteurs');
    await expect(page.getByRole('list', { name: 'Alertes' })).toContainText(/Salon : trop humide \(\d+\s%, 25\s% au plus\), depuis/);
    await expect(page.getByRole('button', { name: /^Salon/ })).toContainText('trop humide');
    expect((await maison.read('journal')).events.map(({ text }) => text)).toEqual(['Salon : trop humide']);

    await page.getByText(/^Prévenir/).click();
    await page.getByRole('checkbox', { name: /Trop humide/ }).uncheck();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByRole('list', { name: 'Alertes' })).toHaveCount(0);
    await expect(page.getByRole('banner').getByRole('link', { name: 'Capteurs', exact: true })).toBeVisible();
});
