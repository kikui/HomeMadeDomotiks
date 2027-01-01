const { test, expect, expectToFit, knowVoice, login, open, speak } = require('../essai');

const line = (page, text) => page.getByRole('listitem').filter({ hasText: text });

test('le journal dit ce qui s’est passé, par qui, et ce qui a échoué', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    // « Parler » n'apparaît qu'une fois une voix apprise.
    await knowVoice(page, maison, 'membre@exemple.test');
    await open(page, 'Ambiances');
    await page.getByRole('button', { name: 'Lancer : Soirée film' }).click();
    await expect(page.getByRole('status')).toHaveText('« Soirée film » est lancée.');
    // N'importe qui peut verrouiller à la voix.
    await maison.hears('Verrouille la porte', 'inconnu');
    await open(page, 'Lumos');
    await speak(page, 'Parler');
    await expect(page.getByText('Porte verrouillée.')).toBeVisible();
    // Ouvrir, non : seul un administrateur en verra la trace.
    await maison.hears('Ouvre la porte', 'inconnu');
    await speak(page, 'Parler');
    await expect(page.getByText(/Voix non reconnue/)).toBeVisible();
    expect((await maison.read('journal?failed=1')).events.map(({ text, problem }) => [text, problem]))
        .toEqual([['Ouverture de la porte demandée', 'Voix non reconnue']]);

    await open(page, 'Règles');
    await page.getByRole('button', { name: 'Je pars : tout éteindre' }).click();
    await expect(page.getByRole('status')).toHaveText('Mode absence activé.');
    await page.getByRole('button', { name: 'Je suis de retour' }).click();
    await expect(page.getByRole('button', { name: 'Je pars : tout éteindre' })).toBeVisible();

    await page.getByRole('link', { name: 'Journal de la maison' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Journal' })).toBeVisible();
    // Dans la page seulement : le résumé de l'absence, au-dessus, a son titre.
    await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText(["Aujourd'hui"]);
    await expect(line(page, 'Ambiance « Soirée film » lancée')).toContainText('Au doigt, par membre');
    await expect(line(page, 'Porte verrouillée').filter({ hasText: 'À la voix' })).toHaveCount(1);
    await expect(line(page, 'Porte verrouillée').filter({ hasText: 'Au départ' })).toHaveCount(1);
    await expect(line(page, 'Robot aspirateur lancé')).toHaveCount(1);
    await expect(line(page, 'Départ : mode absence activé')).toContainText('Au doigt, par membre');
    await expect(line(page, 'Retour : mode absence terminé')).toHaveCount(1);
    await expectToFit(page);

    await page.getByRole('button', { name: 'Ce qui a échoué' }).click();
    await expect(page.getByText('Rien n’a échoué.')).toBeVisible();
});
