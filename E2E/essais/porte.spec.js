const { test, expect, expectToFit, knowVoice, learnVoice, login, open, speak } = require('../essai');

// Un téléphone virtuel : sa clé, et si son propriétaire est reconnu (empreinte, visage ou code).
async function addPhone(page, browserName) {
    if (browserName !== 'chromium') return lendPhone(page.context());
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: { protocol: 'ctap2', transport: 'internal', hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    return { recognize: (isUserVerified) => cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified }) };
}

// Firefox et WebKit n'ont pas de téléphone virtuel : Playwright en prête un, qui signe pour de vrai. Il ne sait pas ne pas reconnaître
// son propriétaire : sa clé lui est retirée, puis rendue. La page n'y voit pas de différence, un refus est un refus.
async function lendPhone(context) {
    await context.credentials.install();
    let taken = [];
    return {
        recognize: async (isUserVerified) => {
            if (isUserVerified) for (const { rpId, ...key } of taken.splice(0)) await context.credentials.create(rpId, key);
            else {
                taken = await context.credentials.get();
                for (const { id } of taken) await context.credentials.delete(id);
            }
        },
    };
}

test('ouvrir la porte : la voix reconnue, puis le téléphone', async ({ page, maison, browserName }) => {
    const phone = await addPhone(page, browserName);
    const isLocked = async () => (await maison.read('porte')).isLocked;
    await login(page, 'admin@exemple.test');

    await learnVoice(page);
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

test('une ambiance verrouille la porte, au doigt puis à la voix', async ({ page, maison, browserName }) => {
    await addPhone(page, browserName);
    const isLocked = async () => (await maison.read('porte')).isLocked;
    const unlock = async () => {
        await open(page, 'Porte');
        await maison.hears('Ouvre la porte');
        await speak(page, 'Parler');
        await page.getByRole('button', { name: 'Confirmer' }).click();
        await expect(page.locator('.status')).toHaveText('Ouverte');
    };
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await open(page, 'Porte');
    await page.getByRole('button', { name: 'Enregistrer ce téléphone' }).click();
    await expect(page.getByRole('button', { name: 'Retirer ce téléphone' })).toBeVisible();

    // « Soirée film » n'y touche pas, tant qu'on ne coche pas la case.
    await unlock();
    await open(page, 'Ambiances');
    await page.getByRole('button', { name: 'Lancer : Soirée film' }).click();
    await expect(page.getByRole('status')).toHaveText('« Soirée film » est lancée.');
    expect(await isLocked()).toBe(false);
    await page.getByRole('button', { name: 'Modifier : Soirée film' }).click();
    await page.getByRole('checkbox', { name: 'Verrouiller la porte' }).check();
    await expectToFit(page);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByText('Verrouille la porte')).toHaveCount(2);
    await page.getByRole('button', { name: 'Lancer : Soirée film' }).click();
    await expect(page.getByRole('status')).toHaveText('« Soirée film » est lancée. La porte est verrouillée.');
    expect(await isLocked()).toBe(true);

    await unlock();
    await open(page, 'Lumos');
    await maison.hears('Bonne nuit');
    await speak(page, 'Parler');
    await expect(page.getByText('Ambiance « Bonne nuit » lancée, porte verrouillée.')).toBeVisible();
    expect(await isLocked()).toBe(true);
    await expect.poll(() => maison.lamps()).toEqual({ plafond: false, chevet: false, bande: false });
});

test('un compte simple voit la porte mais ne peut pas l’ouvrir', async ({ page }) => {
    await login(page, 'membre@exemple.test');
    await open(page, 'Porte');
    await expect(page.getByText('Seul un administrateur peut ouvrir la porte.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Parler' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Enregistrer ce téléphone' })).toHaveCount(0);
});
