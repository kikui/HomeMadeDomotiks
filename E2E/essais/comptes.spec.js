const { test, expect, expectToFit, login, open } = require('../essai');

// La page Comptes s'ouvre depuis Infos.
async function openAccounts(page) {
    await open(page, 'Infos');
    await page.getByRole('link', { name: 'Gérer les comptes' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Comptes' })).toBeVisible();
    await expect(page.getByRole('listitem').first()).toBeVisible();
    await expectToFit(page);
}

async function signIn(page, email, password) {
    await page.goto('/');
    await page.getByLabel('Adresse e-mail').fill(email);
    await page.getByLabel('Mot de passe', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Connexion' }).click();
}

test('créer un compte, changer son mot de passe, le supprimer : son appareil est déconnecté aussitôt', async ({ page, maison, browser }) => {
    await login(page, 'admin@exemple.test');
    await openAccounts(page);
    await page.getByRole('button', { name: 'Nouveau compte' }).click();
    await page.getByLabel('Nom').fill('Léa');
    await page.getByLabel('Adresse e-mail').fill('lea@exemple.test');
    await page.getByLabel('Mot de passe', { exact: true }).fill('premier-mdp');
    await expectToFit(page);
    await page.getByRole('button', { name: 'Créer le compte' }).click();
    await expect(page.getByRole('status')).toHaveText('Le compte de Léa est créé.');
    expect((await maison.read('user/all')).users.map(({ pseudo, isAdmin }) => [pseudo, isAdmin]))
        .toEqual([['admin', true], ['membre', false], ['Léa', false]]);

    // Son téléphone à elle.
    const context = await browser.newContext({ baseURL: maison.url });
    const hers = await context.newPage();
    const loginPage = hers.getByRole('button', { name: 'Connexion' });
    await signIn(hers, 'lea@exemple.test', 'premier-mdp');
    await expect(hers.getByRole('heading', { name: 'Infos serveur' })).toBeVisible();
    await expect(hers.getByRole('link', { name: 'Gérer les comptes' })).toHaveCount(0);
    await open(hers, 'Lumos');

    // Lumos se relit chaque seconde : elle revient seule à la connexion.
    await page.getByRole('button', { name: 'Changer le mot de passe : Léa' }).click();
    await page.getByLabel('Nouveau mot de passe').fill('second-mdp');
    await page.getByRole('button', { name: 'Changer', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('Le mot de passe de Léa est changé.');
    await expect(loginPage).toBeVisible();
    await signIn(hers, 'lea@exemple.test', 'premier-mdp');
    await expect(hers.getByText('Veuillez vérifier vos informations')).toBeVisible();
    await signIn(hers, 'lea@exemple.test', 'second-mdp');
    await expect(hers.getByRole('heading', { level: 1, name: 'Lumos' })).toBeVisible();

    await page.getByRole('button', { name: 'Supprimer : Léa' }).click();
    await expectToFit(page);
    await page.getByRole('button', { name: 'Confirmer la suppression' }).click();
    await expect(page.getByRole('status')).toHaveText('Le compte de Léa est supprimé.');
    await expect(loginPage).toBeVisible();
    await signIn(hers, 'lea@exemple.test', 'second-mdp');
    await expect(hers.getByText('Veuillez vérifier vos informations')).toBeVisible();
    expect((await maison.read('user/all')).users).toHaveLength(2);
    await context.close();
});

test('changer son propre mot de passe : l’actuel est demandé, cet appareil reste connecté', async ({ page }) => {
    await login(page, 'admin@exemple.test');
    await openAccounts(page);
    await page.getByRole('button', { name: 'Changer le mot de passe : admin' }).click();
    await page.getByLabel('Mot de passe actuel').fill('faux');
    await page.getByLabel('Nouveau mot de passe').fill('nouveau-mdp');
    await page.getByRole('button', { name: 'Changer', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('Le mot de passe actuel n’est pas le bon.');
    await page.getByLabel('Mot de passe actuel').fill('demo');
    await page.getByRole('button', { name: 'Changer', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('Votre mot de passe est changé.');
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await open(page, 'Lumos');
});
