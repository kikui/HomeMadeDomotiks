import { toSpeech } from './parole.service';

describe('Ce qui se lit à voix haute', () => {
    it('dit en entier les heures, les durées et les mesures', () => {
        for (const [written, said] of [
            ["S'éteint dans 2 h : Salon.", "S'éteint dans 2 heures, Salon."],
            ["Lampe de chevet : s'éteint dans 1 h 05.", "Lampe de chevet, s'éteint dans 1 heure 5."],
            ["S'éteint dans 5 min : Bande LED.", "S'éteint dans 5 minutes, Bande LED."],
            ['Il reste 1 min.', 'Il reste 1 minute.'],
            ['Réveil de 06:30 à 07:00.', 'Réveil de 6 heures 30 à 7 heures.'],
            ['Chambre : 18,5\u00a0°C.', 'Chambre, 18,5 degrés.'],
            ['Grenier : -3 °C, puis 1,5 °C.', 'Grenier, moins 3 degrés, puis 1,5 degré.'],
            ["Oui, Salle de bain : 82 % d'humidité, trop humide (seuil : 70 %).", "Oui, Salle de bain, 82 pour cent d'humidité, trop humide, seuil, 70 pour cent."],
            ['Allumé : Lampe de chevet (Chambre).', 'Allumé, Lampe de chevet, Chambre.'],
            ['Carte « demo » : ne répond plus.', 'Carte demo, ne répond plus.'],
            ['Demain, 3 heures, 12 lampes.', 'Demain, 3 heures, 12 lampes.']
        ]) expect(toSpeech(written)).toEqual([said]);
    });

    it('une phrase par morceau, et rien pour rien', () => {
        expect(toSpeech("Aujourd'hui : 2 lignes au journal.\n14 h 05 – Porte verrouillée (au départ).\nEst-ce tout ? Oui."))
            .toEqual(["Aujourd'hui, 2 lignes au journal.", '14 heures 5, Porte verrouillée, au départ.', 'Est-ce tout ?', 'Oui.']);
        expect(['', ' . ', '«»'].flatMap(toSpeech)).toEqual([]);
    });
});
