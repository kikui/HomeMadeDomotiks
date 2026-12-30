const fs = require('node:fs/promises');
const { test, expect, login, open } = require('../essai');

const names = async (maison) => (await maison.read('ambiances')).ambiances.map(({ name }) => name);

test("les réglages s'enregistrent dans un fichier, se remettent, et on revient en arrière", async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await open(page, 'Infos');
    await page.getByRole('link', { name: 'Enregistrer les réglages' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Enregistrer dans un fichier' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^maison-reglages-\d{4}-\d{2}-\d{2}\.json$/);
    const file = await download.path();
    const text = await fs.readFile(file, 'utf8');
    expect(JSON.parse(text).horaires).toEqual([{ action: 'ambiance', ambiance: 'Bonne nuit', time: '23:00', days: [1, 2, 3, 4, 5, 6, 7], isEnabled: true }]);
    expect(text).not.toMatch(/exemple\.test|password|membre/);

    // « Bonne nuit » supprimée emporte son horaire : le fichier remet les deux.
    await open(page, 'Ambiances');
    await page.getByRole('button', { name: 'Modifier : Bonne nuit' }).click();
    await page.getByRole('button', { name: 'Supprimer' }).click();
    await page.getByRole('button', { name: 'Confirmer la suppression' }).click();
    await expect.poll(() => names(maison)).toEqual(['Soirée film']);

    await open(page, 'Infos');
    await page.getByRole('link', { name: 'Enregistrer les réglages' }).click();
    await page.locator('input[type=file]').setInputFiles({ name: 'copie.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    await expect(page.getByText('1 ajoutée, 1 inchangée')).toBeVisible();
    expect(await names(maison)).toEqual(['Soirée film']);
    await page.getByRole('button', { name: 'Remettre ces réglages' }).click();
    await expect(page.getByText('Réglages remis.')).toBeVisible();
    expect(await names(maison)).toEqual(['Bonne nuit', 'Soirée film']);
    const { horaires } = await maison.read('horaires');
    const { ambiances } = await maison.read('ambiances');
    expect(horaires.map(({ ambiance, time }) => [ambiance, time])).toEqual([[ambiances[0].id, '23:00']]);

    await page.getByRole('button', { name: "Revenir aux réglages d'avant" }).click();
    await expect(page.getByText("Les réglages d'avant sont revenus.")).toBeVisible();
    expect(await names(maison)).toEqual(['Soirée film']);
});
