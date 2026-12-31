import { withExtremes } from '../../../testing/extremes';
import { History } from '../../Models/capteur.model';
import { extremeText, formatMeasure, formatSince, gapsText, overruns, overrunsText, runs, timeTicks, valueTicks } from './mesures';

describe('Mesures', () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 0, 10) + minutes * 60_000).toISOString();

    it('écrit les mesures en français, et un tiret quand le capteur ne répond pas', () => {
        expect(formatMeasure('temperature', { temperature: 20 })).toBe('20,0\u00a0°C');
        expect(formatMeasure('temperature', { temperature: -3.4 })).toBe('-3,4\u00a0°C');
        expect(formatMeasure('humidity', { humidity: 45.6 })).toBe('46\u00a0%');
        expect(formatMeasure('presence', { presence: false })).toBe('Personne');
        expect(formatMeasure('humidity', { humidity: null })).toBe('—');
    });

    it('écrit un temps écoulé', () => {
        expect([0, 59, 60, 1439, 1440, 3000].map(minutes => formatSince(minutes * 60_000)))
            .toEqual(['1 min', '59 min', '1 h', '23 h', '1 j', '2 j']);
    });

    it('choisit une échelle ronde qui contient toutes les valeurs', () => {
        expect(valueTicks([18.2, 21.4], 3)).toEqual([18, 20, 22]);
        expect(valueTicks([20, 20], 3)).toEqual([18, 19, 20, 21, 22]);
        expect(valueTicks([-3.5, 1], 3)).toEqual([-4, -2, 0, 2]);
        for (const values of [[0, 100], [44, 52], [-40, 85], [20.1, 23.1]]) {
            const ticks = valueTicks(values, 3);
            expect(ticks[0]).toBeLessThanOrEqual(values[0]);
            expect(ticks.at(-1)).toBeGreaterThanOrEqual(values[1]);
            expect(ticks.length).toBeLessThanOrEqual(5);
        }
    });

    it("place les repères de temps : toutes les 6 h, ou chaque jour sur une semaine", () => {
        const to = new Date(2026, 0, 10, 14, 20).getTime();
        expect(timeTicks(to - 86_400_000, to).map(tick => tick.label)).toEqual(['18 h', '0 h', '6 h', '12 h']);
        expect(timeTicks(to - 7 * 86_400_000, to).map(tick => tick.label))
            .toEqual(['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.']);
    });

    it('coupe la courbe sur un trou ou une panne du capteur', () => {
        const history: History = withExtremes({
            from: at(0), to: at(60), stepMinutes: 5,
            points: [[0, 20], [5, 21], [10, null], [15, 20], [40, 20], [58, 20]]
                .map(([minutes, temperature]) => ({ at: at(minutes!), temperature }))
        });
        const all = runs(history, index => history.points[index].temperature !== null);
        expect(all.map(run => run.map(({ index }) => index))).toEqual([[0, 1], [3], [4], [5]]);
        expect(all[3][0].x).toBe(100);
    });

    it('écrit une valeur extrême avec son heure, et son jour sur une semaine', () => {
        const point = { at: new Date(2026, 0, 12, 6, 40).toISOString(), value: 18.2 };
        expect(extremeText('temperature', point, false)).toBe('18,2\u00a0°C à 06:40');
        expect(extremeText('humidity', { ...point, value: 83 }, true)).toBe('83\u00a0%, lun. 06:40');
    });

    it('écrit les trous de mesure : aucun, passés, depuis le début, encore maintenant', () => {
        const to = new Date(2026, 0, 10, 12).getTime();
        const ago = (minutes: number) => new Date(to - minutes * 60_000).toISOString();
        const history = withExtremes({ from: ago(1440), to: ago(0), stepMinutes: 5, points: [] });
        const text = (...gaps: [number, number][]) => gapsText({
            min: null, max: null, gaps: gaps.map(([from, end]) => ({ from: ago(from), to: ago(end) }))
        }, history, false).replaceAll('\u00a0', ' ');
        expect(text()).toBe('jamais');
        expect(text([120, 75])).toBe('1 fois, 45 min, de 10:00 à 10:45');
        expect(text([300, 240], [120, 90])).toBe('2 fois, 1 h 30 en tout ; la dernière de 10:00 à 10:30');
        expect(text([1440, 720])).toBe("1 fois, 12 h, jusqu'à 00:00");
        expect(text([20, 0])).toBe('1 fois, 20 min, en ce moment, depuis 11:40');
    });

    describe('au-delà d\'un seuil', () => {
        // Une journée qui finit à 12 h, heure de l'appareil ; un point toutes les 5 min, les derniers donnés.
        const to = new Date(2026, 0, 10, 12).getTime();
        const day = (values: (number | null)[], first = to - values.length * 300_000): History => withExtremes({
            from: new Date(to - 86_400_000).toISOString(), to: new Date(to).toISOString(), stepMinutes: 5,
            points: values.map((humidity, i) => ({ at: new Date(first + i * 300_000).toISOString(), humidity }))
        });
        const over70 = (history: History) => overruns(history, 'humidity', 70, value => value > 70);
        const text = (history: History) => overrunsText(over70(history), history, false).replaceAll('\u00a0', ' ');

        it('commence et finit là où la courbe coupe le seuil', () => {
            // Points au milieu de leurs 5 min : 11:42:30 (60), 11:47:30 (80), 11:52:30 (80), 11:57:30 (60).
            const history = day([60, 80, 80, 60]);
            const all = over70(history);
            expect(all.length).toBe(1);
            expect(all[0].line.map(({ value }) => value)).toEqual([70, 80, 80, 70]);
            expect((all[0].end - all[0].start) / 100 * 1440).toBeCloseTo(10);
            expect(text(history)).toBe('1 fois, 10 min, de 11:45 à 11:55');
        });

        it('juste au seuil, rien n\'est dépassé', () => {
            expect(text(day([70, 70, 69]))).toBe('jamais');
        });

        it('compte chaque moment, et dit celui qui dure encore', () => {
            expect(text(day([80, 60, 60, 80, 80]))).toBe('2 fois, 15 min en tout ; la dernière en ce moment, depuis 11:50');
        });

        it('un trou coupe le moment ; un point seul dure ses 5 minutes', () => {
            const history = day([80, null, 80, 60]);
            expect(over70(history).map(({ isNow }) => isNow)).toEqual([false, false]);
            expect(text(day([60, null, 80, null]))).toBe('1 fois, 5 min, de 11:50 à 11:55');
        });

        it('déjà dépassé au début de la période : le vrai début est inconnu', () => {
            const values = Array<number>(288).fill(80);
            expect(text(day(values))).toBe('1 fois, 24 h, en ce moment, depuis le début de la période');
            values.fill(60, 12);
            expect(text(day(values))).toMatch(/^1 fois, 1 h, jusqu'à 13:00$/);
        });

        it('marche aussi pour un minimum', () => {
            const history = day([80, 60, 60, 80]);
            expect(overruns(history, 'humidity', 70, value => value < 70).length).toBe(1);
        });
    });
});
