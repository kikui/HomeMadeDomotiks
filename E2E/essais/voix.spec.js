const { test, expect, expectToFit, login, lamp, knowVoice, learnVoice, lendVoice, open, speak } = require('../essai');

test('à la voix : la température d’une pièce, l’aspirateur, puis partir et revenir', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await lamp(page, 'Plafonnier').click();
    await expect.poll(async () => (await maison.lamps()).plafond).toBe(true);
    await knowVoice(page, maison);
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

// Dans la démo, une minute de minuterie passe en une seconde.
test('à la voix : éteindre une pièce au bout d’un temps choisi, et annuler', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    await say('Allume tout');
    await expect.poll(() => maison.lamps()).toEqual({ plafond: true, chevet: true, bande: true });

    await say('Éteins le salon dans deux heures');
    await expect(page.getByText("S'éteint dans 2 h : Salon.")).toBeVisible();
    const cancel = page.getByRole('button', { name: 'Annuler la minuterie : toute la pièce Salon' });
    await expect(cancel).toBeVisible();
    await expectToFit(page);
    expect(await maison.lamps()).toEqual({ plafond: true, chevet: true, bande: true });
    await say('Annule la minuterie');
    await expect(page.getByText('Minuterie annulée : Salon.')).toBeVisible();
    await expect(cancel).toHaveCount(0);

    // Un temps mal entendu n'éteint rien.
    await say('Éteins le chevet dans une lame');
    await expect(page.getByRole('alert')).toContainText('lame');
    expect((await maison.read('lumos')).minuteries).toEqual([]);

    await say('Éteins le chevet dans cinq minutes');
    await expect(page.getByText("S'éteint dans 5 min : Lampe de chevet.")).toBeVisible();
    await expect.poll(() => maison.lamps(), { timeout: 10_000 }).toEqual({ plafond: true, chevet: false, bande: true });
});

test('à la voix : une prise se nomme, « allume tout » n’y touche pas', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await expect(page.getByText('« Allume le ventilateur » ou « Éteins le déshumidificateur »')).toBeVisible();
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('ma-voix.png'), fullPage: true });
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    const ventilateur = async () => (await maison.read('lumos')).prises.find(({ id }) => id === 'ventilateur').isActive;
    await say('Allume tout');
    await expect.poll(() => maison.lamps()).toEqual({ plafond: true, chevet: true, bande: true });
    expect(await ventilateur()).toBe(false);

    await say('Allume le ventilateur');
    await expect(page.getByText('Allumé : Ventilateur.')).toBeVisible();
    await expect(lamp(page, 'Ventilateur')).toContainText('En marche');
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('lumos.png') });
    await say('Éteins tout');
    await expect(page.getByText('Éteint : Plafonnier, Lampe de chevet, Bande LED. Toujours en marche : Ventilateur (Salon).')).toBeVisible();
    await expect.poll(() => maison.lamps()).toEqual({ plafond: false, chevet: false, bande: false });
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('eteins-tout.png') });
    expect(await ventilateur()).toBe(true);

    await say('N’éteins pas le ventilateur');
    await expect(page.getByRole('alert')).toContainText('N’éteins pas le ventilateur');
    expect(await ventilateur()).toBe(true);
    await say('Éteins le ventilateur');
    await expect(lamp(page, 'Ventilateur')).toContainText("À l'arrêt");
    expect(await ventilateur()).toBe(false);
});

test('à la voix : une ambiance se lance sur un ordre, pas sur une question coupée ni un constat', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    await say('Allume tout');
    const lit = { plafond: true, chevet: true, bande: true };
    await expect.poll(() => maison.lamps()).toEqual(lit);
    for (const text of ['Est-ce que bonne nuit est', 'J’ai lancé bonne nuit', 'Bonne nuit à toi']) {
        await say(text);
        await expect(page.getByRole('alert')).toContainText(text);
        await expect(page.getByRole('alert')).toContainText('dites « lance l’ambiance Bonne nuit »');
    }
    await expectToFit(page);
    expect(await maison.lamps()).toEqual(lit);

    await say('Est-ce que tu peux lancer bonne nuit ?');
    await expect(page.getByText('Ambiance « Bonne nuit » lancée, porte verrouillée.')).toBeVisible();
    await expect.poll(async () => (await maison.lamps()).plafond).toBe(false);
});

test('à la voix : « mais bonne nuit » se lance d’un toucher, rien ne part avant', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    const confirm = page.getByRole('button', { name: 'Confirmer', exact: true });
    await say('Allume tout');
    const lit = { plafond: true, chevet: true, bande: true };
    await expect.poll(() => maison.lamps()).toEqual(lit);

    await say('Mais bonne nuit');
    await expect(page.getByText('Lancer l’ambiance « Bonne nuit » ? À confirmer.')).toBeVisible();
    await expect(confirm).toBeVisible();
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('mais-bonne-nuit.png') });
    // Fermer y renonce.
    await page.getByRole('button', { name: 'Fermer la réponse' }).click();
    await expect(confirm).toHaveCount(0);
    // Le nom ou le verbe déformé : proposée aussi.
    for (const text of ['Peux-tu danser bonne nuit', 'Mais bonne mute', 'Donne-lui']) {
        await say(text);
        await expect(page.getByText('Lancer l’ambiance « Bonne nuit » ? À confirmer.')).toBeVisible();
        await page.getByRole('button', { name: 'Fermer la réponse' }).click();
        await expect(confirm).toHaveCount(0);
    }
    for (const text of ['Pas de bonne nuit', 'Remets bonne nuit', 'De bonne nuit', 'Donne-lui la lampe', 'Je m’ennuie']) {
        await say(text);
        await expect(page.getByRole('alert')).toContainText(text);
        await expect(confirm).toHaveCount(0);
    }
    expect(await maison.lamps()).toEqual(lit);

    await say('Mais bonne nuit');
    await confirm.click();
    await expect(page.getByText('Ambiance « Bonne nuit » lancée, porte verrouillée.')).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await expect.poll(async () => (await maison.lamps()).plafond).toBe(false);
});

test('à la voix : « il sent le salon » propose de l’éteindre, d’un toucher ; un constat, rien', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    const confirm = page.getByRole('button', { name: 'Confirmer', exact: true });
    await say('Allume tout');
    const lit = { plafond: true, chevet: true, bande: true };
    await expect.poll(() => maison.lamps()).toEqual(lit);

    await say('Il sent le salon');
    await expect(page.getByText('Éteindre Salon ? À confirmer.')).toBeVisible();
    await expectToFit(page);
    for (const text of ['Il était dans le salon', 'Il sent bon']) {
        await say(text);
        await expect(page.getByRole('alert')).toContainText(text);
        await expect(confirm).toHaveCount(0);
    }
    expect(await maison.lamps()).toEqual(lit);
    await say('Et ça le salon');
    await confirm.click();
    await expect(page.getByText('Éteint : Plafonnier, Bande LED.')).toBeVisible();
    await expect.poll(() => maison.lamps()).toEqual({ plafond: false, chevet: true, bande: false });
    await expect(confirm).toHaveCount(0);
});

test('à la voix : « il sent le chevet » et « allule le ventilateur » se confirment d’un toucher ; un constat ne change rien', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    const confirm = page.getByRole('button', { name: 'Confirmer', exact: true });
    await say('Allume tout');
    const lit = { plafond: true, chevet: true, bande: true };
    await expect.poll(() => maison.lamps()).toEqual(lit);

    await say('Il éteint la bande');
    await expect(page.getByText('Éteindre Bande LED ? À confirmer.')).toBeVisible();
    await expectToFit(page);
    await say('Il était sur la bande');
    await expect(page.getByRole('alert')).toContainText('Il était sur la bande');
    await expect(confirm).toHaveCount(0);
    expect(await maison.lamps()).toEqual(lit);

    await say('Il sent le chevet');
    await confirm.click();
    await expect(page.getByText('Éteint : Lampe de chevet.')).toBeVisible();
    await expect.poll(() => maison.lamps()).toEqual({ ...lit, chevet: false });

    await expect(lamp(page, 'Ventilateur')).toContainText("À l'arrêt");
    await say('Allule le ventilateur');
    await expect(page.getByText('Allumer Ventilateur ? À confirmer.')).toBeVisible();
    await expect(lamp(page, 'Ventilateur')).toContainText("À l'arrêt");
    await confirm.click();
    await expect(page.getByText('Allumé : Ventilateur.')).toBeVisible();
    await expect(lamp(page, 'Ventilateur')).not.toContainText("À l'arrêt");
});

test('une phrase à redire : la tournure qui s’entend mieux, lue sous le refus, puis comprise', async ({ page, maison }) => {
    await page.addInitScript(lendVoice);
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await page.getByLabel('Lire les réponses à voix haute').check();
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    const alert = page.getByRole('alert');
    await say('Je m’en vais');
    await expect(page.getByText('Mode absence activé')).toBeVisible();
    await say('Je s’y rentrais');
    await expect(alert).toContainText('« je suis de retour » s’entend mieux.');
    expect((await maison.read('absence')).isActive).toBe(true);
    await say('Je suis de retour');
    await expect(page.getByText('Bon retour : mode absence terminé.')).toBeVisible();
    await expect(alert).toHaveCount(0);

    await say('Allume tout');
    await expect.poll(async () => (await maison.lamps()).plafond).toBe(true);
    await page.evaluate(() => window.essaiDit.splice(0));
    await say('La nuit');
    await expect(alert).toContainText('« La nuit » : Je ne connais pas « nuit ».');
    await expect(alert).toContainText('Pour cette ambiance, « lance l’ambiance Bonne nuit » s’entend mieux.');
    await expect.poll(() => page.evaluate(() => window.essaiDit.join(' '))).toContain('lance l’ambiance Bonne nuit s’entend mieux');
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('conseil.png') });
    await expect(page.getByRole('button', { name: 'Confirmer', exact: true })).toHaveCount(0);
    expect((await maison.lamps()).plafond).toBe(true);
    await say('Pas de bonne nuit');
    await expect(alert).toContainText('Quel jour ?');
    await expect(alert).not.toContainText('s’entend mieux');
    await say('Lance l’ambiance Bonne nuit');
    await expect(page.getByText('Ambiance « Bonne nuit » lancée, porte verrouillée.')).toBeVisible();
    await expect.poll(async () => (await maison.lamps()).plafond).toBe(false);
});

test('à la voix : demander ce qui est allumé, l’état de la porte et le temps qui reste ne change rien', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    await say('Allume le chevet');
    await expect.poll(() => maison.lamps()).toEqual({ plafond: false, chevet: true, bande: false });
    const before = await maison.read('porte');

    await say('Qu’est-ce qui est allumé ?');
    await expect(page.getByText('Allumé : Lampe de chevet (Chambre).')).toBeVisible();
    await expectToFit(page);
    await say('Est-ce que la bande est allumée ?');
    await expect(page.getByText('Non, éteint : Bande LED.')).toBeVisible();
    await say('Est-ce que la porte est verrouillée ?');
    await expect(page.getByText(before.isLocked ? 'Oui, la porte est verrouillée.' : "Non, la porte n'est pas verrouillée.")).toBeVisible();

    await say('Éteins le chevet dans deux heures');
    await expect(page.getByText("S'éteint dans 2 h : Lampe de chevet.")).toBeVisible();
    await say('Combien de temps reste-t-il à la minuterie ?');
    // Une minute y passe en une seconde.
    await expect(page.getByText(/Lampe de chevet : s'éteint dans (2 h|1 h \d\d)\./)).toBeVisible();

    // Un constat n'est pas un ordre.
    await say('Le chevet est éteint');
    await expect(page.getByRole('alert')).toContainText('est-ce que');
    expect(await maison.lamps()).toEqual({ plafond: false, chevet: true, bande: false });
    expect((await maison.read('porte')).isLocked).toBe(before.isLocked);
});

test('à la voix : demander le prochain réveil et le prochain horaire ne change rien', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    await say('Ai-je un réveil demain ?');
    await expect(page.getByText(/Non, aucun réveil prévu demain, /)).toBeVisible();
    await say('Réveille-moi demain à sept heures avec la bande');
    await page.getByRole('button', { name: 'Confirmer' }).click();
    await expect(page.getByText(/Réveil réglé pour demain, /)).toBeVisible();

    await say('À quelle heure est mon réveil ?');
    await expect(page.getByText(/Prochain réveil demain, .+, à 7 h : Bande LED\./)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirmer' })).toHaveCount(0);
    await expectToFit(page);
    // L'horaire de la démo, « Bonne nuit » à 23 h.
    await say('À quelle heure est bonne nuit ?');
    await expect(page.getByText(/Prochain horaire .+, à 23 h : Bonne nuit\./)).toBeVisible();
    await expectToFit(page);

    // Un constat n'est pas une question, ni un ordre.
    await say('J’ai un réveil demain');
    await expect(page.getByRole('alert')).toContainText('J’ai un réveil demain');
    const { reveils } = await maison.read('reveils');
    expect(reveils.map(({ time, skipped }) => [time, skipped])).toEqual([['07:00', []]]);
    expect(await maison.lamps()).toEqual({ plafond: false, chevet: false, bande: false });
});

test('« Parler » depuis n’importe quelle page : la page ouverte suit aussitôt, sans passer par Lumos', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await expect(page.getByRole('button', { name: 'Parler' })).toHaveCount(0);
    await learnVoice(page);
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    // Dès la voix apprise, sur cette page même.
    await say('Allume le salon');
    await expect(page.getByText('Allumé : Plafonnier, Bande LED.')).toBeVisible();
    await expect.poll(async () => (await maison.lamps()).plafond).toBe(true);

    await open(page, 'Robot');
    // La réponse parlait de la page d'avant.
    await expect(page.getByText('Allumé : Plafonnier, Bande LED.')).toHaveCount(0);
    await say('Lance l’aspirateur');
    await expect(page.getByText('Robot aspirateur lancé.')).toBeVisible();
    await expect(page.getByRole('main').getByText('Nettoie')).toBeVisible();
    await expectToFit(page);
    await page.getByRole('button', { name: 'Fermer la réponse' }).click();
    await expect(page.getByText('Robot aspirateur lancé.')).toHaveCount(0);

    // Changer de page en parlant ne coupe pas la phrase.
    await maison.hears('Je m’en vais');
    await page.getByRole('button', { name: 'Parler' }).click();
    await expect(page.getByRole('button', { name: "J'ai fini" })).toBeVisible();
    await page.waitForTimeout(1000);
    await open(page, 'Règles');
    await page.getByRole('button', { name: "J'ai fini" }).click();
    await expect(page.getByText(/Mode absence activé/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Je suis de retour' })).toBeVisible();
    expect((await maison.read('absence')).isActive).toBe(true);

    // Tout en bas, rien de la page ne reste sous le bouton.
    await open(page, 'Capteurs');
    await say('Je suis rentré');
    await expect(page.getByText(/mode absence terminé/)).toBeVisible();
    // Le résumé du retour s'ajoute ensuite à la page et l'allonge : défiler de nouveau.
    await expect(async () => {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        const button = await page.getByRole('button', { name: 'Parler' }).boundingBox();
        const last = await page.evaluate(() => {
            const main = document.querySelector('main');
            return main.getBoundingClientRect().bottom - parseFloat(getComputedStyle(main).paddingBottom);
        });
        expect(last).toBeLessThanOrEqual(button.y);
    }).toPass({ timeout: 10_000 });
});

test('« réveille-moi » et « pas de réveil » : réglé ou sauté pour un seul jour, visible dans la page Règles', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    const alarms = async () => (await maison.read('reveils')).reveils.map(({ lamp, time, date, skipped }) => [lamp.id, time, date !== null, skipped.length]);
    await open(page, 'Règles');
    await say('Réveille-moi demain à sept heures avec la bande');
    await expect(page.getByText(/Réveil demain, .* à 7 h : Bande LED\. À confirmer\.$/)).toBeVisible();
    expect(await alarms()).toEqual([]);
    await expectToFit(page);
    await page.getByRole('button', { name: 'Confirmer', exact: true }).click();
    await expect(page.getByText(/^Réveil réglé pour demain, .* à 7 h : Bande LED\.$/)).toBeVisible();
    await expect(page.getByText(/^Une seule fois, .*, de 06:30 à 07:00/)).toBeVisible();
    await expectToFit(page);
    expect(await alarms()).toEqual([['bande', '07:00', true, 0]]);

    await say('Réveille-moi à guitare');
    await expect(page.getByRole('alert')).toContainText('pas compris l’heure');
    await say('Le réveil est à huit heures');
    await expect(page.getByRole('alert')).toContainText('Le réveil est à huit heures');
    await expect(page.getByRole('button', { name: 'Confirmer', exact: true })).toHaveCount(0);
    expect(await alarms()).toEqual([['bande', '07:00', true, 0]]);
    await page.getByRole('button', { name: 'Fermer la réponse' }).click();
    await page.getByRole('button', { name: 'Supprimer : Bande LED à 07:00' }).click();
    await expect(page.getByText('Aucun réveil.')).toBeVisible();

    // Un réveil de tous les jours, réglé au doigt.
    await page.getByRole('button', { name: 'Nouveau réveil' }).click();
    for (const day of ['samedi', 'dimanche']) await page.getByLabel(day).check();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await say('Pas de réveil demain');
    await expect(page.getByText(/Pas de réveil demain, .* \(7 h\).* À confirmer\.$/)).toBeVisible();
    expect(await alarms()).toEqual([['bande', '07:00', false, 0]]);
    await page.getByRole('button', { name: 'Confirmer', exact: true }).click();
    await expect(page.getByText(/^Pas de réveil demain, [^(]*\.$/)).toBeVisible();
    expect(await alarms()).toEqual([['bande', '07:00', false, 1]]);
    await expectToFit(page);
    await page.getByRole('button', { name: 'Rétablir : Bande LED à 07:00' }).click();
    await expect(page.getByText('ne saute plus aucun jour')).toBeVisible();
    expect(await alarms()).toEqual([['bande', '07:00', false, 0]]);
});

test('« pas de Bonne nuit ce soir » : à confirmer, puis sauté dans la page Règles ; « rétablis » le remet', async ({ page, maison }) => {
    await login(page, 'membre@exemple.test');
    await learnVoice(page);
    await open(page, 'Règles');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    const confirm = page.getByRole('button', { name: 'Confirmer', exact: true });
    const lines = page.getByRole('region', { name: "D'ici demain soir" }).getByRole('listitem');
    const skipped = async () => (await maison.read('horaires')).horaires.map((horaire) => horaire.skipped.length);
    // Sans jour, l'ambiance ne se lance pas non plus.
    await say('Pas de bonne nuit');
    await expect(page.getByRole('alert')).toContainText('Quel jour ?');
    await expect(confirm).toHaveCount(0);

    await say('Pas de bonne nuit ce soir');
    await expect(page.getByText(/Sauter une seule fois : aujourd'hui, .*, à 23 h : Bonne nuit\. .* À confirmer\.$/)).toBeVisible();
    expect(await skipped()).toEqual([0]);
    await expectToFit(page);
    await confirm.click();
    await expect(page.getByText(/^Sauté une seule fois : aujourd'hui, .*, à 23 h : Bonne nuit\.$/)).toBeVisible();
    await expect(lines).toHaveText([/Sauté cette fois\.\s*Rétablir$/, /»\s*Sauter$/]);
    expect(await skipped()).toEqual([1]);
    await expectToFit(page);

    await say('Rétablis bonne nuit ce soir');
    await expect(page.getByText(/Rétablir : aujourd'hui, .* À confirmer\.$/)).toBeVisible();
    expect(await skipped()).toEqual([1]);
    await confirm.click();
    await expect(lines).toHaveText([/»\s*Sauter$/, /»\s*Sauter$/]);
    expect(await skipped()).toEqual([0]);
    // Rien ne s'est lancé.
    expect((await maison.read('journal')).events.map(({ text, how }) => [text.split(',')[0], how])).toEqual([['Horaire rétabli', 'À la voix'], ['Horaire sauté', 'À la voix']]);
});

// Dans la démo, dix minutes de silence passent en dix secondes.
test('à la voix : « est-ce que tout va bien ? » suit les alertes, sans rien y changer', async ({ page, maison }) => {
    test.setTimeout(120_000);
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    await say('Est-ce que tout va bien ?');
    await expect(page.getByText('Oui, aucune alerte.')).toBeVisible();
    // Un constat n'est pas une question.
    await say('Tout va bien');
    await expect(page.getByRole('alert')).toContainText('est-ce que tout va bien');

    await maison.plugs(false);
    await expect.poll(async () => (await maison.read('alertes')).alertes.length, { timeout: 60_000 }).toBe(4);
    const before = await maison.read('alertes');
    await say('Y a-t-il une alerte ?');
    // Les trois capteurs se taisent avec leur carte : une seule phrase pour eux.
    await expect(page.getByText(/Oui, 4 alertes\. Carte « demo » : ne répond plus depuis \d+ h.* \(Plafonnier, Lampe de chevet, Bande LED, Ventilateur, Déshumidificateur\)\. Salon, Chambre, Salle de bain : capteur muet depuis \d+ h[^.]*\.$/)).toBeVisible();
    await expectToFit(page);
    expect((await maison.read('alertes')).alertes).toEqual(before.alertes);

    await maison.plugs(true);
    await expect.poll(async () => (await maison.read('alertes')).alertes.length, { timeout: 30_000 }).toBe(0);
    await say('Est-ce que les lampes répondent ?');
    await expect(page.getByText('Oui, aucune carte de lampes muette.')).toBeVisible();
});

test('à la voix : la température et l’humidité d’une pièce, puis sa carte débranchée', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await expect(page.getByText(/Est-ce que la salle de bain est humide \?/)).toBeVisible();
    await expectToFit(page);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    const lamps = await maison.lamps();
    await maison.feels('salle-de-bain', { humidity: 82 });
    await maison.feels('chambre', { temperature: 18.5 });
    await expect(async () => {
        await say('Est-ce que la salle de bain est humide ?');
        await expect(page.getByText("Oui, Salle de bain : 82 % d'humidité, trop humide (seuil : 70 %).")).toBeVisible({ timeout: 2000 });
    }).toPass();
    await expectToFit(page);
    await say('Il fait combien dans la chambre ?');
    await expect(page.getByText('Chambre : 18,5 °C.')).toBeVisible();
    await say('Quelle est la pièce la plus humide ?');
    await expect(page.getByText("Salle de bain : 82 % d'humidité, la plus humide des 3 pièces mesurées.")).toBeVisible();
    await say('Où fait-il le plus froid ?');
    await expect(page.getByText('Chambre : 18,5 °C, la plus froide des 3 pièces mesurées.')).toBeVisible();
    await say('Combien a-t-il fait cette nuit dans la chambre ?');
    await expect(page.getByText(/Cette nuit, de(?:puis)? 22 h.* Chambre : (?:toujours|au plus bas) [\d,]+ °C/)).toBeVisible();
    await say('Quelle a été l’humidité de la salle de bain aujourd’hui ?');
    await expect(page.getByText(/Aujourd'hui, depuis minuit\. Salle de bain : (?:toujours|au plus bas) [\d,]+ % d'humidité/)).toBeVisible();
    await say('Combien a-t-il fait hier dans la chambre ?');
    await expect(page.getByText(/Hier, de minuit à minuit\. Chambre : (?:toujours|au plus bas) [\d,]+ °C/)).toBeVisible();
    // Le point en cours est une moyenne de 5 minutes : 82 % à l'instant ne suffit pas toujours à dire oui.
    await say('Est-ce que la salle de bain a été humide aujourd’hui ?');
    await expect(page.getByText(/(?:Oui|Non)\. Aujourd'hui, depuis minuit\. Salle de bain : .*au plus haut [\d,]+ % d'humidité \(.*\), seuil : 70 %\./)).toBeVisible();
    await expectToFit(page);
    await say('La salle de bain est humide');
    await expect(page.getByRole('alert')).toContainText('est-ce que');
    expect(await maison.lamps()).toEqual(lamps);

    await maison.plugs(false);
    await expect(async () => {
        await say('Est-ce que la salle de bain est humide ?');
        await expect(page.getByText(/Je ne sais pas\. Salle de bain : le capteur ne répond .*à la dernière mesure : 82 % d'humidité/)).toBeVisible({ timeout: 2000 });
    }).toPass();
    await say('Où fait-il le plus chaud ?');
    await expect(page.getByText(/Je ne sais pas\. Capteurs laissés de côté : Salon \(ne répond .*Chambre \(ne répond .*Salle de bain \(ne répond /)).toBeVisible();
    await expectToFit(page);
});

test('à la voix : ce que la maison a fait aujourd’hui et en mon absence, en quelques lignes', async ({ page, maison }) => {
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    const answer = page.locator('.heard');
    await say('Qu’est-ce qui s’est passé en mon absence ?');
    await expect(answer).toContainText('Aucune absence connue');
    await say('Je m’en vais');
    await expect(answer).toContainText('Mode absence activé');
    await expect.poll(async () => (await maison.read('journal')).events.filter(({ how }) => how === 'Au départ').length).toBe(2);
    await say('Je suis rentré');
    await expect(answer).toContainText('mode absence terminé');
    await say('Qu’est-ce qui s’est passé en mon absence ?');
    await expect(answer).toContainText('Pendant la dernière absence');
    await expect(answer).toContainText('Porte verrouillée (au départ).');
    await say('Qu’est-ce qui s’est passé aujourd’hui ?');
    await expect(answer).toContainText("Aujourd'hui : ");
    // Une chose par ligne, et tout tient dans l'écran.
    expect((await answer.innerText()).split('\n').length).toBeGreaterThan(3);
    await expect(answer).toBeInViewport({ ratio: 1 });
    await expectToFit(page);
});

// Dans la démo, une minute d'attente passe en une seconde : cinq secondes pour sortir.
test('à la voix : si quelqu’un est passé en mon absence, et où', async ({ page, maison }) => {
    test.setTimeout(90_000);
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    const answer = page.locator('.heard');
    await say('Est-ce que quelqu’un est passé en mon absence ?');
    await expect(answer).toContainText('Aucune absence connue');
    await say('Je m’en vais');
    await expect(answer).toContainText('Mode absence activé');
    await page.waitForTimeout(6000);
    await say('Est-ce que quelqu’un est passé en mon absence ?');
    await expect(answer).toContainText(/^[^]*Non\. Depuis le départ, .*je n'ai vu passer personne\./);
    await maison.walks('salon');
    await expect.poll(async () => (await maison.read('alertes')).alertes.filter(({ kind }) => kind === 'presence').length).toBe(1);
    await say('Où est-ce que quelqu’un est passé en mon absence ?');
    await expect(answer).toContainText(/quelqu'un est passé\. Salon : à .*\(encore là en ce moment\)\./);
    await say('Est-ce que quelqu’un est passé dans la chambre en mon absence ?');
    await expect(answer).toContainText(/Non\. .*je n'ai vu passer personne \(Chambre\)\. Ailleurs, quelqu'un est passé\. Salon : à /);
    await expect(answer).toBeInViewport({ ratio: 1 });
    await expectToFit(page);
});

test('à la voix : s’il y a quelqu’un en ce moment, et un capteur muet n’est pas « personne »', async ({ page, maison }) => {
    test.setTimeout(90_000);
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    await open(page, 'Lumos');
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    const answer = page.locator('.heard');
    const sees = async (id) => (await maison.read('capteurs')).capteurs.find((sensor) => sensor.id === id).measures.presence;
    const before = await sees('salon');
    if (before) await maison.walks('salon');
    await expect.poll(() => sees('salon')).toBe(false);
    await say('Y a-t-il quelqu’un dans le salon ?');
    await expect(answer).toContainText('Non. Je ne vois personne en ce moment : Salon.');
    await maison.walks('salon');
    await expect.poll(() => sees('salon')).toBe(true);
    await say('Y a-t-il quelqu’un dans le salon ?');
    await expect(answer).toContainText("Oui. Quelqu'un en ce moment : Salon.");
    await say('Est-ce que la chambre est vide ?');
    await expect(answer).toContainText("Ailleurs, quelqu'un en ce moment : Salon.");
    await maison.plugs(false);
    await expect.poll(async () => (await maison.read('capteurs')).capteurs.every(({ isOnline }) => !isOnline), { timeout: 20_000 }).toBe(true);
    await say('Est-ce que la maison est vide ?');
    await expect(answer).toContainText(/Je ne sais pas\. .*Salon.* : le capteur ne répond/);
    await expect(answer).not.toContainText('Je ne vois personne');
    await expect(answer).toBeInViewport({ ratio: 1 });
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('presence-voix.png') });
});

test('lire les réponses à voix haute : coupé au départ, coché une fois pour cet appareil, muet quand on parle', async ({ page, maison }) => {
    await page.addInitScript(lendVoice);
    await login(page, 'admin@exemple.test');
    await knowVoice(page, maison);
    const said = () => page.evaluate(() => window.essaiDit.splice(0));
    const say = async (text) => {
        await maison.hears(text);
        await speak(page, 'Parler');
    };
    const box = page.getByLabel('Lire les réponses à voix haute');
    await expect(box).not.toBeChecked();
    await say('Allume le chevet');
    await expect(page.getByText('Allumé : Lampe de chevet.')).toBeVisible();
    expect(await said()).toEqual([]);

    await box.check();
    expect(await said()).toEqual(['Je lirai mes réponses à voix haute.']);
    await box.scrollIntoViewIfNeeded();
    await expectToFit(page);
    await page.screenshot({ path: test.info().outputPath('voix-haute.png') });

    // Rouverte, l'application s'en souvient.
    await page.reload();
    await expect(box).toBeChecked();
    await open(page, 'Lumos');
    await say('Éteins le chevet dans deux heures');
    await expect(page.getByText("S'éteint dans 2 h : Lampe de chevet.")).toBeVisible();
    await expect.poll(said).toEqual(["S'éteint dans 2 heures, Lampe de chevet."]);
    await say('Le chevet est allumé');
    await expect(page.getByRole('alert')).toContainText('est-ce que');
    const refusal = await said();
    expect(refusal.length).toBeGreaterThan(0);
    expect(refusal.join(' ')).not.toContain('MICRO OUVERT');
});
