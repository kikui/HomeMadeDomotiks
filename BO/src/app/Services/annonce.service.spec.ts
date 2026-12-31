import { TestBed } from '@angular/core/testing';
import { Alerte, AlerteAppareil, AlerteCapteur } from '../Models/alerte.model';
import { AnnonceService } from './annonce.service';
import { ParoleService } from './parole.service';

const HUMIDE: AlerteCapteur = {
    card: 'demo', id: 'salon', room: 'Salon', kind: 'humid', label: 'trop humide', detail: '78 %, 70 % au plus', since: '2030-01-05T13:00:00Z', canForget: false
};
const ROBOT: AlerteAppareil = {
    card: null, id: 'robot', room: null, kind: 'robot', name: 'Robot aspirateur', label: 'bloqué', detail: null, since: '2030-01-05T13:00:00Z', canForget: false
};
const HUMIDE_DIT = ['Nouvelle alerte.', 'Salon, trop humide, 78 pour cent, 70 pour cent au plus.'];
const ROBOT_DIT = ['Nouvelle alerte.', 'Robot aspirateur, bloqué.'];

// La vraie voix de l'application ; l'appareil et l'horloge sont simulés.
describe('Alertes dites à voix haute', () => {
    const said: string[] = [];
    const cancel = vi.fn();
    let annonces: AnnonceService;
    let parole: ParoleService;

    const heard = () => said.splice(0);
    function reopen() {
        TestBed.resetTestingModule();
        parole = TestBed.inject(ParoleService);
        annonces = TestBed.inject(AnnonceService);
    }
    // Le menu relit les alertes toutes les 10 s.
    function read(...alertes: Alerte[]) {
        vi.advanceTimersByTime(10_000);
        annonces.hear(alertes);
        return heard();
    }

    beforeEach(() => {
        vi.useFakeTimers({ now: new Date(2030, 0, 5, 14) });
        localStorage.clear();
        localStorage.setItem('readsAlerts', '1');
        heard();
        cancel.mockClear();
        vi.stubGlobal('speechSynthesis', {
            getVoices: () => [{ name: 'Voix du téléphone', lang: 'fr-FR', localService: true }], addEventListener: () => { }, cancel,
            speak: ({ text }: { text: string }) => said.push(text)
        });
        vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(readonly text: string) { } });
        reopen();
    });

    afterEach(() => {
        // Ne laisse pas d'écoute du premier appui aux tests suivants.
        document.dispatchEvent(new Event('click'));
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('une alerte qui arrive se dit une seule fois ; déjà là à l’ouverture, jamais', () => {
        expect(read(HUMIDE)).toEqual([]);
        expect(read(HUMIDE, ROBOT)).toEqual(ROBOT_DIT);
        expect(read(HUMIDE, ROBOT)).toEqual([]);
        // Cachée puis reprise (carte muette), et l'application rouverte : toujours la même.
        expect([read(), read(HUMIDE, ROBOT)]).toEqual([[], []]);
        reopen();
        expect([read(), read(HUMIDE, ROBOT)]).toEqual([[], []]);
        // Finie, puis recommencée : une autre.
        expect(read(HUMIDE, { ...ROBOT, since: '2030-01-05T14:00:00Z' })).toEqual(ROBOT_DIT);
    });

    it('coupé au départ, et à part du réglage des réponses', () => {
        localStorage.clear();
        reopen();
        read();
        parole.turn(true);
        heard();
        expect(read(HUMIDE)).toEqual([]);
        parole.turn(false);
        parole.turnAlerts(true);
        expect([heard(), localStorage.getItem('readsAlerts'), localStorage.getItem('readsAloud')]).toEqual([['Je dirai les alertes à voix haute.'], '1', null]);
        // Arrivée réglage coupé : elle ne se dit pas après.
        expect(read(HUMIDE)).toEqual([]);
        parole.say('Une réponse.');
        expect(read(HUMIDE, ROBOT)).toEqual(ROBOT_DIT);
        cancel.mockClear();
        parole.turnAlerts(false);
        expect([cancel.mock.calls.length, localStorage.getItem('readsAlerts')]).toEqual([1, null]);
    });

    it('pendant que le micro écoute, elle attend ; elle se dit une fois le micro fermé', () => {
        read();
        parole.listen(annonces);
        heard();
        expect([read(HUMIDE), read(HUMIDE)]).toEqual([[], []]);
        parole.release(annonces);
        expect([read(HUMIDE), read(HUMIDE)]).toEqual([HUMIDE_DIT, []]);
    });

    it('la nuit, de 22 h à 7 h, rien ne se dit, et rien le matin non plus', () => {
        for (const [hour, minute, expected] of [[21, 59, HUMIDE_DIT], [22, 0, []], [3, 0, []], [6, 59, []], [7, 0, HUMIDE_DIT]] as const) {
            localStorage.removeItem('knownAlerts');
            vi.setSystemTime(new Date(2030, 0, 6, hour, minute));
            annonces.hear([]);
            annonces.hear([HUMIDE]);
            expect(heard(), `${hour} h ${minute}`).toEqual(expected);
        }
        localStorage.removeItem('knownAlerts');
        vi.setSystemTime(new Date(2030, 0, 6, 6, 59, 55));
        annonces.hear([]);
        annonces.hear([HUMIDE]);
        expect(read(HUMIDE)).toEqual([]);
    });

    it('arrivée pendant que la page était cachée ou l’API en panne : elle ne vient plus d’arriver', () => {
        read();
        vi.advanceTimersByTime(3_600_000);
        expect(read(HUMIDE)).toEqual([]);
        expect(read(HUMIDE, ROBOT)).toEqual(ROBOT_DIT);
    });

    it('plusieurs à la fois : trois en entier, puis le compte', () => {
        const rooms = ['Salon', 'Chambre', 'Cuisine', 'Entrée', 'Bureau'].map(room => ({ ...HUMIDE, id: room, room, detail: null }));
        read();
        expect(read(...rooms.slice(0, 2))).toEqual(['2 nouvelles alertes.', 'Salon, trop humide.', 'Chambre, trop humide.']);
        localStorage.removeItem('knownAlerts');
        expect(read(...rooms)).toEqual(['5 nouvelles alertes.', 'Salon, trop humide.', 'Chambre, trop humide.', 'Cuisine, trop humide.', 'Et 2 autres.']);
    });

    it('rouverte, le premier appui autorise le navigateur à parler, une seule fois', () => {
        document.dispatchEvent(new Event('click'));
        document.dispatchEvent(new Event('click'));
        expect(heard()).toEqual(['']);
    });
});
