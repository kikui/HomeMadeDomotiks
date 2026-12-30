import { PriseRunning } from '../../Models/prise.model';
import { whyText } from './pourquoi';

describe('Pourquoi une prise tourne', () => {
    const RULE: PriseRunning = { by: 'rule', measure: 'humidity', room: 'Chambre', isPaused: false, minutes: 40 };
    const HAND: PriseRunning = { by: 'hand', measure: null, room: null, isPaused: false, minutes: 65 };

    it('dit la cause et la durée', () => {
        expect(whyText(RULE)).toBe('Trop humide, chambre, depuis 40 min');
        expect(whyText({ ...RULE, measure: 'temperature', room: 'WC', minutes: 0 })).toBe("Trop chaud, WC, depuis moins d'une minute");
        expect(whyText({ ...RULE, room: null })).toBe('Trop humide, depuis 40 min');
        expect(whyText({ ...RULE, measure: null, room: null })).toBe('Lancée par une règle, depuis 40 min');
        expect(whyText({ ...RULE, isPaused: true })).toBe('Lancée par une règle, en pause, depuis 40 min');
        expect(whyText(HAND)).toBe('À la main, depuis 1 h 05');
        expect(whyText({ ...HAND, by: 'voice', minutes: 3 * 1440 + 5 })).toBe('À la voix, depuis 3 jours');
    });

    it("n'invente pas une durée inconnue", () => {
        expect(whyText({ ...HAND, minutes: null })).toBe('À la main');
    });
});
