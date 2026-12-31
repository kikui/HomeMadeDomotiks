import { withExtremes } from '../../../testing/extremes';
import { DropTime, History } from '../../Models/capteur.model';
import { openAt, openings, openingsText } from './fenetres';

// Une journée qui finit à 12 h, heure de l'appareil, puis une semaine.
const to = new Date(2026, 0, 10, 12).getTime();
const ago = (minutes: number) => new Date(to - minutes * 60_000).toISOString();
const period = (minutes: number, stepMinutes: number): History => withExtremes({ from: ago(minutes), to: ago(0), stepMinutes, points: [] });
const day = period(1440, 5);
const week = period(7 * 1440, 30);
const drop = (from: number, end: number, isNow = false, high = 20, low = 16.2): DropTime => ({ from: ago(from), to: ago(end), high, low, isNow });
const text = (drops: DropTime[], history = day) => openingsText(drops, history, history === week).replaceAll('\u00a0', ' ');

describe('Quand une fenêtre a semblé ouverte', () => {
    it('se place sur l’axe du temps, de la chute à la remontée', () => {
        const [first, second] = openings([drop(720, 648), drop(144, 72)], day);
        expect(first).toMatchObject({ isFromStart: false, isNow: false });
        expect([first.start, first.end, second.start, second.end].map(x => Math.round(x * 100) / 100)).toEqual([50, 55, 90, 95]);
        // Sur une semaine, au même instant : rien n'est lissé, la chute vient de l'API et pas des moyennes montrées.
        expect(Math.round(openings([drop(1008, 504)], week)[0].end)).toBe(95);
    });

    it('dit combien de fois, de quand à quand, et de combien la température est tombée la dernière fois', () => {
        expect(text([])).toBe('jamais');
        expect(text([drop(180, 130)])).toBe('1 fois, 50 min, de 09:00 à 09:50 ; température tombée de 20,0 °C à 16,2 °C');
        expect(text([drop(600, 540, false, 21, 15), drop(180, 130)]))
            .toBe('2 fois, 1 h 50 en tout ; la dernière de 09:00 à 09:50 ; température tombée de 20,0 °C à 16,2 °C');
        expect(text([drop(3 * 1440 + 180, 3 * 1440 + 130)], week)).toBe('1 fois, 50 min, de mer. 09:00 à mer. 09:50 ; température tombée de 20,0 °C à 16,2 °C');
    });

    it('ne coupe ni une durée ni une température en fin de ligne', () => {
        expect(openingsText([drop(600, 480)], day, false)).toBe('1 fois, 2\u00a0h, de 02:00 à 04:00 ; température tombée de 20,0\u00a0°C à 16,2\u00a0°C');
    });

    it('commencée avant la période, pas encore remontée, ou finie avant la période', () => {
        expect(openings([drop(1500, 1380), drop(30, 0, true)], day)).toMatchObject([{ start: 0, isFromStart: true, isNow: false }, { end: 100, isFromStart: false, isNow: true }]);
        expect(text([drop(1500, 1380)])).toBe("1 fois, 1 h, jusqu'à 13:00 ; température tombée de 20,0 °C à 16,2 °C");
        expect(text([drop(30, 0, true, 19.4, 14)])).toBe('1 fois, 30 min, en ce moment, depuis 11:30 ; température tombée de 19,4 °C à 14,0 °C');
        // La page garde un historique d'une minute : ce qui a fini avant lui n'y est plus, et sa chute ne se dit pas.
        expect(openings([drop(1600, 1441)], day)).toEqual([]);
        expect(text([drop(1600, 1441, false, 30, 10)])).toBe('jamais');
        expect(text([drop(180, 130), drop(1600, 1441, false, 30, 10)])).toMatch(/de 20,0 °C à 16,2 °C$/);
    });

    it('ouverte pendant un point, même un instant', () => {
        const drops = [drop(18, 17)];
        expect(openAt(drops, ago(20), 5)).toBe(true);
        expect(openAt(drops, ago(25), 5)).toBe(false);
        expect(openAt(drops, ago(15), 5)).toBe(false);
        expect(openAt(drops, ago(30), 30)).toBe(true);
    });
});
