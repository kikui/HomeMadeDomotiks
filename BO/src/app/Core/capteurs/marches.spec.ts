import { withExtremes } from '../../../testing/extremes';
import { History, PlugRuns } from '../../Models/capteur.model';
import { moments, momentsText, runningAt } from './marches';

// Une journée qui finit à 12 h, heure de l'appareil ; un point toutes les 5 min, les derniers donnés.
const to = new Date(2026, 0, 10, 12).getTime();
const ago = (minutes: number) => new Date(to - minutes * 60_000).toISOString();
const day = (values: (number | null)[]): History => withExtremes({
    from: ago(1440), to: ago(0), stepMinutes: 5, points: values.map((humidity, i) => ({ at: ago((values.length - i) * 5), humidity }))
});
const plug = (...runs: [number, number, boolean?][]): PlugRuns => ({
    card: 'demo', id: 'sec', name: 'Déshumidificateur', runs: runs.map(([from, end, isNow = false]) => ({ from: ago(from), to: ago(end), isNow }))
});
const text = (prise: PlugRuns, history: History) => momentsText(moments(prise, history), history, 'humidity', false).replaceAll('\u00a0', ' ');

describe('Quand une prise a tourné', () => {
    it('ne coupe ni une durée ni une mesure en fin de ligne', () => {
        const history = day([60, 80, 75, 65, 60]);
        expect(momentsText(moments(plug([120, 60], [20, 5]), history), history, 'humidity', false))
            .toBe('2 fois, 1\u00a0h\u00a015 en tout ; la dernière de 11:40 à 11:55 ; humidité de 80\u00a0% à 65\u00a0% pendant ce temps');
    });

    it("dit combien de temps, de quand à quand, et ce que la mesure est devenue la dernière fois", () => {
        const history = day([60, 80, 75, 65, 60]);
        expect(text(plug([20, 5]), history)).toBe('1 fois, 15 min, de 11:40 à 11:55 ; humidité de 80 % à 65 % pendant ce temps');
        expect(text(plug([120, 60], [20, 5]), history)).toBe('2 fois, 1 h 15 en tout ; la dernière de 11:40 à 11:55 ; humidité de 80 % à 65 % pendant ce temps');
        expect(text(plug(), history)).toBe('jamais');
    });

    it('trop court, ou sans mesure : rien sur la mesure', () => {
        expect(text(plug([20, 15]), day([60, 80, 75, 65, 60]))).toBe('1 fois, 5 min, de 11:40 à 11:45');
        expect(text(plug([20, 5]), day([60, 80, null, null, 60]))).toBe('1 fois, 15 min, de 11:40 à 11:55');
    });

    it('commencée avant la période, ou encore en marche', () => {
        expect(moments(plug([3000, 1380], [30, 0, true]), day([]))).toMatchObject([{ start: 0, isFromStart: true, isNow: false }, { end: 100, isFromStart: false, isNow: true }]);
        expect(text(plug([3000, 1380]), day([]))).toBe("1 fois, 1 h, jusqu'à 13:00");
        expect(text(plug([30, 0, true]), day([]))).toBe('1 fois, 30 min, en ce moment, depuis 11:30');
        // La page garde un historique d'une minute : ce qui a fini avant lui n'y est plus.
        expect(moments(plug([3000, 1441]), day([]))).toEqual([]);
    });

    it('en marche pendant un point, même un instant', () => {
        const prises = [plug([18, 17])];
        expect(runningAt(prises, ago(20), 5)).toEqual(prises);
        expect(runningAt(prises, ago(25), 5)).toEqual([]);
        expect(runningAt(prises, ago(15), 5)).toEqual([]);
    });
});
