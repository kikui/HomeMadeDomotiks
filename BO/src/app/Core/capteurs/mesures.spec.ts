import { History } from '../../Models/capteur.model';
import { formatMeasure, formatSince, runs, timeTicks, valueTicks } from './mesures';

describe('Mesures', () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 0, 10) + minutes * 60_000).toISOString();

    it('écrit les mesures en français, et un tiret quand le capteur ne répond pas', () => {
        expect(formatMeasure('temperature', { temperature: 20 })).toBe('20,0 °C');
        expect(formatMeasure('temperature', { temperature: -3.4 })).toBe('-3,4 °C');
        expect(formatMeasure('humidity', { humidity: 45.6 })).toBe('46 %');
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
        const history: History = {
            from: at(0), to: at(60), stepMinutes: 5,
            points: [[0, 20], [5, 21], [10, null], [15, 20], [40, 20], [58, 20]]
                .map(([minutes, temperature]) => ({ at: at(minutes!), temperature }))
        };
        const all = runs(history, index => history.points[index].temperature !== null);
        expect(all.map(run => run.map(({ index }) => index))).toEqual([[0, 1], [3], [4], [5]]);
        expect(all[3][0].x).toBe(100);
    });
});
