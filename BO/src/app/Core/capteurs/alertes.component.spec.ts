import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { Alerte, AlerteAppareil, AlerteCapteur, AlerteCarte, Seuils } from '../../Models/alerte.model';
import { Capteur } from '../../Models/capteur.model';
import { AlerteService } from '../../Services/alerte.service';

const URL = 'api/v1/alertes';
const SALON: Capteur = {
    card: 'demo', id: 'salon', room: 'Salon', measures: { temperature: 20, humidity: 78 }, presenceAt: null, isOnline: true
};
const CAVE: Capteur = { ...SALON, id: 'cave', room: 'Cave', measures: { temperature: 12 } };
const HUMIDE: AlerteCapteur = {
    card: 'demo', id: 'salon', room: 'Salon', kind: 'humid', label: 'trop humide', detail: '78 %, 70 % au plus',
    since: new Date(Date.now() - 45 * 60_000).toISOString(), canForget: false
};
const MUET: AlerteCapteur = { ...HUMIDE, id: 'grenier', room: 'Grenier', kind: 'silent', label: 'capteur muet', detail: null, canForget: true };
const CARTE: AlerteCarte = {
    card: 'entree', id: null, room: null, kind: 'card', label: 'ne répond plus', detail: null, since: HUMIDE.since, canForget: true,
    lamps: [{ id: 'plafond', name: 'Plafonnier', room: 'Entrée' }, { id: 'applique', name: 'Applique', room: null }]
};
const ROBOT: AlerteAppareil = {
    card: null, id: 'robot', room: null, kind: 'robot', name: 'Robot aspirateur', label: 'bloqué', detail: 'brosse coincée', since: HUMIDE.since, canForget: false
};
const SERRURE: AlerteAppareil = { ...ROBOT, id: 'serrure', kind: 'lock', name: 'Serrure', label: 'ne répond plus', detail: null };
const SEUILS: Seuils[] = [
    { card: 'demo', id: 'salon', minTemperature: 15, maxTemperature: 28, maxHumidity: 70 }, { card: 'demo', id: 'cave', minTemperature: null, maxTemperature: null, maxHumidity: 65 }
];

// Les alertes dans l'application, avec le vrai service ; l'API et l'horloge sont simulées.
describe('Alertes', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;

    const text = (selector: string) => [...page.querySelectorAll(selector)].map(e => e.textContent!.replace(/\s+/g, ' ').trim());
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('main button')].find(b => b.textContent!.includes(label))!;
    const inputs = (type: string) => [...page.querySelectorAll<HTMLInputElement>(`app-seuils input[type=${type}]`)];

    async function wait(ms: number) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
    }

    async function answer(alertes: Alerte[] = [], seuils = SEUILS) {
        api.expectOne({ method: 'GET', url: URL }).flush({ alertes, seuils });
        await wait(1);
    }

    // La page Capteurs n'est pas le sujet : répondre à ce qu'elle demande.
    async function answerPage(...capteurs: Capteur[]) {
        for (const request of api.match('api/v1/capteurs').filter(({ cancelled }) => !cancelled)) request.flush({ capteurs });
        await wait(1);
        for (const request of api.match(({ url }) => url.endsWith('/history'))) {
            request.flush({ from: '2030-01-01T00:00:00Z', to: '2030-01-02T00:00:00Z', stepMinutes: 5, points: [] });
        }
        await wait(1);
    }

    // Ni la page Lumos : elle relit ses lampes chaque seconde.
    async function answerLamps() {
        for (const request of api.match('api/v1/lumos').filter(({ cancelled }) => !cancelled)) request.flush({ lumos: [] });
        await wait(1);
    }

    async function write(input: HTMLInputElement, value: string | boolean) {
        if (typeof value === 'boolean') input.checked = value;
        else input.value = value;
        input.dispatchEvent(new Event(typeof value === 'boolean' ? 'change' : 'input'));
        await wait(1);
    }

    async function open(url: string) {
        TestBed.inject(Router).navigateByUrl(url);
        await wait(10);
    }

    beforeEach(() => {
        vi.useFakeTimers();
        sessionStorage.clear();
        localStorage.clear();
        sessionStorage.setItem('token', fakeToken({ expiresAt: Date.now() + 3_600_000 }));
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes),
                { provide: AlerteService, useClass: AlerteService }
            ]
        });
        api = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(AppComponent);
        page = fixture.nativeElement;
    });

    afterEach(() => {
        fixture.destroy();
        vi.restoreAllMocks();
        vi.useRealTimers();
        api.verify();
    });

    it("le nombre d'alertes se voit sur l'onglet Capteurs depuis une autre page, relu toutes les 10 s", async () => {
        await open('/journal');
        await answer();
        expect(page.querySelector('.badge')).toBeNull();
        for (const [alertes, shown] of [[[HUMIDE], '1 alerte'], [[HUMIDE, MUET], '2 alertes']] as const) {
            await wait(10_000);
            await answer([...alertes]);
            expect(text('nav a[href$=capteurs] .badge')).toEqual([shown]);
        }
        // Une panne ne les efface pas.
        await wait(10_000);
        api.expectOne(URL).error(new ProgressEvent('error'));
        await wait(1);
        expect(text('.badge')).toEqual(['2 alertes']);
        await wait(10_000);
        await answer();
        expect(page.querySelector('.badge')).toBeNull();
        // Le journal n'est pas le sujet.
        api.match(({ url }) => url.includes('/journal'));
    });

    it('rien n’est demandé page cachée', async () => {
        await open('/capteurs');
        await answer();
        await answerPage(SALON);
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        await wait(60_000);
        api.expectNone(URL);
        hidden.mockReturnValue(false);
        document.dispatchEvent(new Event('visibilitychange'));
        await wait(1);
        await answer([HUMIDE]);
        expect(text('.badge')).toEqual(['1 alerte']);
        await answerPage(SALON);
    });

    it('la page Capteurs dit quoi, où et depuis quand, et le marque sur la pièce', async () => {
        await open('/capteurs');
        await answer([HUMIDE, MUET]);
        await answerPage(SALON, CAVE);
        expect(text('app-alertes li p')).toEqual([
            'Salon : trop humide (78 %, 70 % au plus), depuis 45 min.', 'Grenier : capteur muet, depuis 45 min.'
        ]);
        expect(text('.room .warning')).toEqual(['trop humide']);
    });

    it('règle les seuils d’une pièce ; une relecture n’efface pas ce qui est écrit', async () => {
        await open('/capteurs');
        await answer();
        await answerPage(SALON, CAVE);
        expect(text('app-seuils summary')).toEqual(['Prévenir moins de 15,0 °C, plus de 28,0 °C, plus de 70 %']);
        await write(inputs('number')[2], '65');
        await write(inputs('checkbox')[0], false);
        await wait(10_000);
        await answer();
        await answerPage(SALON, CAVE);
        expect(inputs('number').map(({ value, disabled }) => [value, disabled])).toEqual([['15', true], ['28', false], ['65', false]]);

        button('Enregistrer').click();
        const request = api.expectOne({ method: 'PUT', url: `${URL}/demo/salon` });
        expect(request.request.body).toEqual({ minTemperature: null, maxTemperature: 28, maxHumidity: 65 });
        const saved = { card: 'demo', id: 'salon', minTemperature: null, maxTemperature: 28, maxHumidity: 65 };
        request.flush(saved);
        await wait(1);
        await answer([], [saved, SEUILS[1]]);
        expect(text('app-seuils [role=status]')).toEqual(['Alertes enregistrées : Salon.']);
        expect(text('app-seuils summary')).toEqual(['Prévenir plus de 28,0 °C, plus de 65 %']);
    });

    it('ne montre que ce que le capteur mesure, et garde l’autre seuil', async () => {
        await open('/capteurs');
        await answer();
        await answerPage(SALON, CAVE);
        await write(inputs('number')[0], '18');
        button('Cave').click();
        await wait(1);
        await answerPage(SALON, CAVE);
        expect(text('app-seuils summary')).toEqual(['Prévenir seulement si le capteur est muet']);
        expect(inputs('number').map(({ value }) => value), 'rien de ce qui était écrit pour le salon').toEqual(['15', '28']);
        await write(inputs('checkbox')[0], true);
        for (const wrong of ['', '36', '-11']) {
            await write(inputs('number')[0], wrong);
            expect(button('Enregistrer').disabled).toBe(true);
        }
        await write(inputs('number')[0], '8.5');
        button('Enregistrer').click();
        const request = api.expectOne({ method: 'PUT', url: `${URL}/demo/cave` });
        expect(request.request.body).toEqual({ minTemperature: 8.5, maxTemperature: null, maxHumidity: 65 });
        request.flush({ message: 'Seuil refusé' }, { status: 400, statusText: 'Bad Request' });
        await wait(1);
        expect(text('app-seuils [role=alert]')).toEqual(['Seuil refusé']);
        expect(inputs('number')[0].value).toBe('8.5');
    });

    it('trop chaud : se dit, se marque sur la pièce et se règle, jamais plus bas que trop froid', async () => {
        await open('/capteurs');
        await answer([{ ...HUMIDE, kind: 'hot', label: 'trop chaud', detail: '31 °C, 28 °C au plus' }]);
        await answerPage(SALON, CAVE);
        expect(text('nav a[href$=capteurs] .badge')).toEqual(['1 alerte']);
        expect(text('app-alertes li p')).toEqual(['Salon : trop chaud (31 °C, 28 °C au plus), depuis 45 min.']);
        expect(text('.room .warning')).toEqual(['trop chaud']);
        await write(inputs('number')[1], '15');
        expect(text('app-seuils [role=alert]')).toEqual(['« Trop froid » doit être plus bas que « trop chaud ».']);
        expect(button('Enregistrer').disabled).toBe(true);
        await write(inputs('checkbox')[0], false);
        expect(text('app-seuils [role=alert]')).toEqual([]);
        await write(inputs('checkbox')[0], true);
        await write(inputs('number')[1], '32.5');
        button('Enregistrer').click();
        const request = api.expectOne({ method: 'PUT', url: `${URL}/demo/salon` });
        expect(request.request.body).toEqual({ minTemperature: 15, maxTemperature: 32.5, maxHumidity: 70 });
        request.flush({ card: 'demo', id: 'salon', ...request.request.body as object });
        await wait(1);
        await answer();
    });

    it('une carte de lampes muette se dit dans Lumos, avec ses lampes, et pas dans Capteurs', async () => {
        await open('/lumos');
        await answer([CARTE, HUMIDE]);
        await answerLamps();
        expect(text('nav a[href$=lumos] .badge')).toEqual(['1 alerte']);
        expect(text('nav a[href$=capteurs] .badge')).toEqual(['1 alerte']);
        expect(text('app-alertes li p')).toEqual([
            'Carte « entree » : ne répond plus, depuis 45 min.', 'Lampes injoignables : Plafonnier (Entrée), Applique.'
        ]);
        // De retour : l'alerte s'en va seule.
        await wait(9_990);
        await answerLamps();
        await answer([HUMIDE]);
        expect(text('app-alertes li')).toEqual([]);
        expect(page.querySelector('nav a[href$=lumos] .badge')).toBeNull();

        await open('/capteurs');
        await answerPage(SALON);
        expect(text('app-alertes li p')).toEqual(['Salon : trop humide (78 %, 70 % au plus), depuis 45 min.']);
        await answerLamps();
    });

    it('le robot bloqué se dit dans Robot, la serrure muette dans Porte, sans rien à oublier', async () => {
        await open('/robot');
        await answer([SERRURE, ROBOT, HUMIDE]);
        const badges = () => Object.fromEntries([...page.querySelectorAll('header a')].filter(a => a.querySelector('.badge'))
            .map(a => [a.getAttribute('href'), a.querySelector('.badge')!.textContent!.trim()]));
        expect(badges()).toEqual({ '/capteurs': '1 alerte', '/robot': '1 alerte', '/porte': '1 alerte' });
        expect(text('app-alertes li')).toEqual(['Robot aspirateur : bloqué (brosse coincée), depuis 45 min.']);
        await open('/porte');
        expect(text('app-alertes li')).toEqual(['Serrure : ne répond plus, depuis 45 min.']);
        expect(page.querySelector('app-alertes button')).toBeNull();
        // De retour : l'alerte s'en va seule.
        await wait(9_980);
        await answer([HUMIDE]);
        expect([badges(), text('app-alertes li')]).toEqual([{ '/capteurs': '1 alerte' }, []]);
        // Les pages Robot et Porte ne sont pas le sujet.
        api.match(({ url }) => url.endsWith('/robot') || url.endsWith('/porte'));
    });

    it('oublie une carte retirée, après confirmation ; un refus se lit', async () => {
        await open('/lumos');
        await answer([CARTE]);
        await answerLamps();
        button('Oublier cette carte').click();
        await wait(1);
        api.expectNone({ method: 'DELETE' });
        expect(text('app-alertes .hint')[0]).toContain('ses lampes quitteront cette page');
        button("Confirmer l'oubli").click();
        api.expectOne({ method: 'DELETE', url: `${URL}/entree` }).flush({ message: 'Cette carte répond' }, { status: 409, statusText: 'Conflict' });
        await wait(1);
        expect(text('app-alertes [role=alert]')).toEqual(['Cette carte répond']);
        button("Confirmer l'oubli").click();
        api.expectOne({ method: 'DELETE', url: `${URL}/entree` }).flush(null);
        await wait(1);
        await answer();
        expect(text('app-alertes li')).toEqual([]);
        expect(text('app-alertes [role=status]')).toEqual(['Carte « entree » oubliée.']);
        await answerLamps();
    });

    it('oublie un capteur muet, après confirmation', async () => {
        await open('/capteurs');
        await answer([HUMIDE, MUET]);
        await answerPage(SALON);
        expect(text('app-alertes button')).toEqual(['Oublier ce capteur']);
        button('Oublier ce capteur').click();
        await wait(1);
        api.expectNone({ method: 'DELETE' });
        button("Confirmer l'oubli").click();
        api.expectOne({ method: 'DELETE', url: `${URL}/demo/grenier` }).flush(null);
        await wait(1);
        await answer([HUMIDE]);
        expect(text('app-alertes li').length).toBe(1);
        expect(text('app-alertes [role=status]')).toEqual(['« Grenier » est oublié.']);
    });
});
