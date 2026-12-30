const { test, expect, login, lamp, learnVoice, open, speak } = require('../essai');

test('à la voix : la température d’une pièce, l’aspirateur, puis partir et revenir', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await lamp(page, 'Plafonnier').click();
    await expect.poll(async () => (await maison.lamps()).plafond).toBe(true);
    await learnVoice(page);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };

    await say('Quelle est la température du salon ?');
    await expect(page.getByText(/Salon : [\d,]+ °C\./)).toBeVisible();

    await say('Lance l’aspirateur');
    await expect(page.getByText('Robot aspirateur lancé.')).toBeVisible();
    expect((await maison.read('robot')).status).toBe('cleaning');
    await say('Arrête l’aspirateur');
    await expect(page.getByText('Robot aspirateur arrêté.')).toBeVisible();
    expect((await maison.read('robot')).status).toBe('idle');

    // Une phrase qui commence comme un départ n'en est pas un.
    await say('Je m’en vais me coucher');
    await expect(page.getByRole('alert')).toContainText('Je m’en vais me coucher');
    expect((await maison.read('absence')).isActive).toBe(false);

    await say('Je m’en vais');
    await expect(page.getByText(/Mode absence activé/)).toBeVisible();
    await expect(lamp(page, 'Plafonnier')).toContainText('Éteinte');
    await expect.poll(async () => (await maison.read('robot')).status).toBe('cleaning');
    expect((await maison.read('absence')).isActive).toBe(true);

    await say('Je suis rentré');
    await expect(page.getByText(/mode absence terminé/)).toBeVisible();
    expect((await maison.read('absence')).isActive).toBe(false);
});
