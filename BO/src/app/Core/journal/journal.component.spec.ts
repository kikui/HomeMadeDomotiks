import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { JournalEvent } from '../../Models/journal.model';
import { JournalComponent } from './journal.component';

const URL = 'api/v1/journal?limit=100';
const FAILED = URL + '&failed=1';
// Un mercredi, à l'heure de l'appareil.
const NOW = new Date(2030, 0, 16, 14, 0);

const event = (id: string, at: Date, text: string, rest: Partial<JournalEvent> = {}): JournalEvent =>
    ({ id, at: at.toISOString(), text, how: null, person: null, problem: null, ...rest });
const EVENTS = [
    event('4', new Date(2030, 0, 16, 9, 5), 'Porte ouverte', { how: 'À la voix', person: 'Léa' }),
    event('3', new Date(2030, 0, 16, 0, 0), 'Robot aspirateur lancé'),
    event('2', new Date(2030, 0, 15, 23, 59), 'Ambiance « Nuit » pas lancée', { how: 'Horaire de 23:59', problem: 'Aucune lampe joignable' }),
    event('1', new Date(2030, 0, 13, 12, 0), 'Départ : mode absence activé', { how: 'Au doigt' })
];

describe('Page Journal', () => {
    let fixture: ComponentFixture<JournalComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;

    const texts = (selector: string) => [...page.querySelectorAll(selector)].map(e => e.textContent!.trim().replace(/\s+/g, ' '));
    const button = (label: string) => [...page.querySelectorAll('button')].find(b => b.textContent!.trim() === label)!;

    async function wait(ms = 0) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }
    async function answer(url: string, events: JournalEvent[], hasMore = false) {
        api.expectOne(url).flush({ events, hasMore });
        await wait();
    }

    beforeEach(async () => {
        vi.useFakeTimers({ now: NOW });
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
        api = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(JournalComponent);
        page = fixture.nativeElement;
        await wait();
    });

    afterEach(() => {
        fixture.destroy();
        vi.useRealTimers();
        api.verify();
    });

    it('range les lignes par jour, avec comment, par qui et ce qui a échoué', async () => {
        expect(page.textContent).toContain('Chargement');
        await answer(URL, EVENTS);
        expect(texts('h2')).toEqual(["Aujourd'hui", 'Hier', 'Dimanche 13 janvier']);
        expect(texts('li')).toEqual([
            '09:05Porte ouverteÀ la voix, par Léa', '00:00Robot aspirateur lancé',
            '23:59Ambiance « Nuit » pas lancéeHoraire de 23:59Aucune lampe joignable', '12:00Départ : mode absence activéAu doigt'
        ]);
        expect(texts('.problem')).toEqual(['Aucune lampe joignable']);
        expect(button('Voir plus')).toBeUndefined();
    });

    it('« Ce qui a échoué » ne montre que les échecs, et abandonne la lecture en cours', async () => {
        const pending = api.expectOne(URL);
        button('Ce qui a échoué').click();
        await wait();
        expect(pending.cancelled).toBe(true);
        await answer(FAILED, [EVENTS[2]]);
        expect(texts('li').length).toBe(1);
        expect(button('Ce qui a échoué').getAttribute('aria-pressed')).toBe('true');
        await wait(5000);
        await answer(FAILED, []);
        expect(page.textContent).toContain('Rien n’a échoué.');

        button('Tout').click();
        await wait();
        expect(page.textContent).toContain('Chargement');
        await answer(URL, []);
        expect(page.textContent).toContain('Rien pour l’instant.');
    });

    it('« Voir plus » demande cent lignes de plus et garde celles affichées en attendant', async () => {
        await answer(URL, EVENTS.slice(0, 1), true);
        button('Voir plus').click();
        await wait();
        expect(texts('li').length).toBe(1);
        await answer('api/v1/journal?limit=200', EVENTS);
        expect(texts('li').length).toBe(4);
        await wait(5000);
        await answer('api/v1/journal?limit=200', EVENTS);
    });

    it("API en panne : garde les lignes, réessaie seule puis retire l'alerte", async () => {
        await answer(URL, EVENTS);
        await wait(5000);
        api.expectOne(URL).error(new ProgressEvent('error'));
        await wait();
        expect(texts('[role=alert]')[0]).toContain('ne répond pas');
        expect(texts('.old li').length).toBe(4);
        await wait(5000);
        await answer(URL, EVENTS);
        expect(page.querySelector('[role=alert]')).toBeNull();
    });
});
