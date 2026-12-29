const { test, expect, expectToFit, login, open, speak } = require('../essai');

// Un téléphone virtuel : sa clé, et si son propriétaire est reconnu (empreinte, visage ou code).
async function addPhone(page) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: { protocol: 'ctap2', transport: 'internal', hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    return { recognize: (isUserVerified) => cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified }) };
}

test('ouvrir la porte : la voix reconnue, puis le téléphone', async ({ page, maison }) => {
    const phone = await addPhone(page);
    const isLocked = async () => (await maison.read('porte')).isLocked;
    await login(page, 'admin@exemple.test');

    await page.getByRole('link', { name: 'Apprendre ma voix' }).click();
    for (let i = 1; i <= 5; i++) {
        await expect(page.getByRole('heading', { name: `Phrase ${i} sur 5` })).toBeVisible();
        await speak(page, 'Lire la phrase');
    }
    await expect(page.getByRole('heading', { name: 'Votre voix est apprise' })).toBeVisible();
    await expectToFit(page);

    await open(page, 'Porte');
    const state = page.locator('.status');
    const confirm = page.getByRole('button', { name: 'Confirmer' });
    await expect(state).toHaveText('Verrouillée');
    await page.getByRole('button', { name: 'Enregistrer ce téléphone' }).click();
    await expect(page.getByRole('button', { name: 'Retirer ce téléphone' })).toBeVisible();

    // Une autre voix ne demande même pas la confirmation.
    await maison.hears('Ouvre la porte', 'inconnu');
    await speak(page, 'Parler');
    await expect(page.getByText('Voix non reconnue : rien n’a été fait.')).toBeVisible();
    expect((await maison.read('porte')).request).toBeNull();

    // La bonne voix seule n'ouvre pas, un téléphone dans d'autres mains non plus.
    await maison.hears('Ouvre la porte');
    await speak(page, 'Parler');
    await expect(page.getByText("Demandé à l'instant par la voix de admin.")).toBeVisible();
    await expectToFit(page);
    expect(await isLocked()).toBe(true);
    await phone.recognize(false);
    await confirm.click();
    await expect(page.getByText(/^Rien n'a été confirmé/)).toBeVisible();
    expect(await isLocked()).toBe(true);

    await phone.recognize(true);
    await confirm.click();
    await expect(state).toHaveText('Ouverte');
    await expect(page.getByText(/^Se verrouillera seule à/)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Dernières ouvertures' }).getByRole('listitem')).toHaveCount(1);
    expect(await isLocked()).toBe(false);

    await page.getByRole('button', { name: 'Verrouiller' }).click();
    await expect(state).toHaveText('Verrouillée');
    expect(await isLocked()).toBe(true);
});

test('un compte simple voit la porte mais ne peut pas l’ouvrir', async ({ page }) => {
    await login(page, 'membre@exemple.test');
    await open(page, 'Porte');
    await expect(page.getByText('Seul un administrateur peut ouvrir la porte.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Parler' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Enregistrer ce téléphone' })).toHaveCount(0);
});
