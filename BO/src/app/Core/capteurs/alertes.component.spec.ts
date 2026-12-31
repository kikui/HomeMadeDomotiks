import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { withExtremes } from '../../../testing/extremes';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { Alerte, AlerteAppareil, AlerteCapteur, AlerteCarte, AlertePassage, AlertePrise, Seuils } from '../../Models/alerte.model';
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
const PRISE: AlertePrise = {
    card: 'demo', id: 'ventilateur', room: 'Salon', kind: 'plug', name: 'Ventilateur', label: 'toujours en marche', detail: 'à la main',
    since: new Date(Date.now() - 7 * 3_600_000).toISOString(), isAtLeast: false, canForget: false
};
const PASSAGE: AlertePassage = {
    card: 'demo', id: 'salon', room: 'Salon', kind: 'presence', label: "quelqu'un est là", detail: null, since: new Date(Date.now() - 3 * 60_000).toISOString(), until: null, canForget: false
};
const SEUILS: Seuils[] = [
    { card: 'demo', id: 'salon', minTemperature: 15, maxTemperature: 28, maxHumidity: 70, maxDrop: null }, { card: 'demo', id: 'cave', minTemperature: null, maxTemperature: null, maxHumidity: 65, maxDrop: null }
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

    async function answer(alertes: Alerte[] = [], seuils = SEUILS, hours: number | null = 6) {
        api.expectOne({ method: 'GET', url: URL }).flush({ alertes, seuils, prises: { hours }, passages: { ignored: [] } });
        await wait(1);
    }

    // La page Capteurs n'est pas le sujet : répondre à ce qu'elle demande.
    async function answerPage(...capteurs: Capteur[]) {
        for (const request of api.match('api/v1/capteurs').filter(({ cancelled }) => !cancelled)) request.flush({ capteurs });
        await wait(1);
        for (const request of api.match(({ url }) => url.endsWith('/history'))) {
            request.flush(withExtremes({ from: '2030-01-01T00:00:00Z', to: '2030-01-02T00:00:00Z', stepMinutes: 5, plugs: [], drops: [], points: [] }));
        }
        await wait(1);
    }

    // Ni la page Lumos : elle relit ses lampes chaque seconde.
    async function answerLamps(prises: object[] = []) {
        for (const request of api.match('api/v1/lumos').filter(({ cancelled }) => !cancelled)) request.flush({ lumos: [], prises });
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
        expect(inputs('number').map(({ value, disabled }) => [value, disabled])).toEqual([['15', true], ['28', false], ['65', false], ['3', true]]);

        button('Enregistrer').click();
        const request = api.expectOne({ method: 'PUT', url: `${URL}/demo/salon` });
        expect(request.request.body).toEqual({ minTemperature: null, maxTemperature: 28, maxHumidity: 65, maxDrop: null });
        const saved = { card: 'demo', id: 'salon', minTemperature: null, maxTemperature: 28, maxHumidity: 65, maxDrop: null };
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
        expect(inputs('number').map(({ value }) => value), 'rien de ce qui était écrit pour le salon').toEqual(['15', '28', '3']);
        await write(inputs('checkbox')[0], true);
        for (const wrong of ['', '36', '-11']) {
            await write(inputs('number')[0], wrong);
            expect(button('Enregistrer').disabled).toBe(true);
        }
        await write(inputs('number')[0], '8.5');
        button('Enregistrer').click();
        const request = api.expectOne({ method: 'PUT', url: `${URL}/demo/cave` });
        expect(request.request.body).toEqual({ minTemperature: 8.5, maxTemperature: null, maxHumidity: 65, maxDrop: null });
        request.flush({ message: 'Seuil refusé' }, { status: 400, statusText: 'Bad Request' });
        await wait(1);
        expect(text('app-seuils [role=alert]')).toEqual(['Seuil refusé']);
        expect(inputs('number')[0].value).toBe('8.5');
    });

    it('montre sur les courbes les seuils de la pièce et les moments où ils sont dépassés', async () => {
        await open('/capteurs');
        await answer();
        const history = (points: object[]) => {
            const to = Date.now();
            return withExtremes({
                from: new Date(to - 86_400_000).toISOString(), to: new Date(to).toISOString(), stepMinutes: 5, plugs: [], drops: [],
                points: points.map((point, i) => ({ at: new Date(to - (points.length - i) * 300_000).toISOString(), temperature: 20, humidity: 60, ...point }))
            });
        };
        for (const request of api.match('api/v1/capteurs').filter(({ cancelled }) => !cancelled)) request.flush({ capteurs: [SALON, CAVE] });
        await wait(1);
        api.expectOne(({ url }) => url.endsWith('/salon/history')).flush(history([{}, { humidity: 80 }, { humidity: 80 }, {}]));
        await wait(1);
        expect(text('app-courbe .limit')).toEqual(['Trop froid', 'Trop chaud', 'Trop humide']);
        expect(text('app-courbe ul[aria-label^=Seuils] li').slice(0, 2)).toEqual(['Trop froid (moins de 15,0 °C) : jamais', 'Trop chaud (plus de 28,0 °C) : jamais']);
        expect(text('app-courbe ul[aria-label^=Seuils] li')[2]).toMatch(/^Trop humide \(plus de 70 %\) : 1 fois, 10 min, de \d\d:\d\d à \d\d:\d\d$/);
        expect(page.querySelectorAll('app-courbe .over').length).toBe(1);
        expect(page.querySelectorAll('app-courbe path.beyond').length).toBe(1);
        // Le seuil est dans le cadre, repères compris.
        const tops = [...page.querySelectorAll<HTMLElement>('app-courbe .limit')].map(line => parseFloat(line.style.top));
        expect(tops.every(top => top >= 0 && top <= 100)).toBe(true);

        // Des seuils changés, lus au tour suivant : les courbes suivent sans relire l'historique. Trop loin, un seuil se dit sans aplatir la courbe.
        await wait(10_000);
        for (const request of api.match('api/v1/capteurs').filter(({ cancelled }) => !cancelled)) request.flush({ capteurs: [SALON, CAVE] });
        await answer([], [{ ...SEUILS[0], minTemperature: -5, maxTemperature: 19, maxHumidity: null, maxDrop: null }]);
        expect(text('app-courbe .limit')).toEqual(['Trop chaud']);
        expect(text('app-courbe ul[aria-label^=Seuils] li')[0]).toBe('Trop froid (moins de -5,0 °C, hors de la courbe) : jamais');
        expect(text('app-courbe ul[aria-label^=Seuils] li')[1]).toMatch(/^Trop chaud \(plus de 19,0 °C\) : 1 fois, 20 min, en ce moment, depuis/);
        expect(text('app-courbe ul[aria-label^=Seuils] li').length).toBe(2);

        // La chute qui fait supposer une fenêtre ouverte se dit avec les seuils de la température, même sans aucune sur la période.
        await wait(10_000);
        for (const request of api.match('api/v1/capteurs').filter(({ cancelled }) => !cancelled)) request.flush({ capteurs: [SALON, CAVE] });
        await answer([], [{ ...SEUILS[0], maxHumidity: null, maxDrop: 3.5 }]);
        expect(text('app-courbe ul[aria-label^=Seuils] li')).toEqual(
            ['Trop froid (moins de 15,0 °C) : jamais', 'Trop chaud (plus de 28,0 °C) : jamais', 'Fenêtre peut-être ouverte (chute de 3,5 °C en 30 min) : jamais']);
        expect(page.querySelectorAll('app-courbe .opened').length).toBe(0);
    });

    it('une fenêtre peut-être ouverte : se dit, se marque sur la pièce, et la chute se règle', async () => {
        await open('/capteurs');
        const seuils = { ...SEUILS[0], maxDrop: 3 };
        await answer([{ ...HUMIDE, kind: 'drop', label: 'fenêtre peut-être ouverte', detail: 'de 20,5 °C à 16,8 °C' }], [seuils, SEUILS[1]]);
        await answerPage(SALON, CAVE);
        expect(text('nav a[href$=capteurs] .badge')).toEqual(['1 alerte']);
        expect(text('app-alertes li p')).toEqual(['Salon : fenêtre peut-être ouverte (de 20,5 °C à 16,8 °C), depuis 45 min.']);
        expect(text('.room .warning')).toEqual(['fenêtre peut-être ouverte']);
        expect(text('app-seuils summary')).toEqual(['Prévenir moins de 15,0 °C, plus de 28,0 °C, plus de 70 %, chute de 3,0 °C en 30 min']);
        for (const wrong of ['0.5', '10.5', '']) {
            await write(inputs('number')[3], wrong);
            expect(button('Enregistrer').disabled).toBe(true);
        }
        await write(inputs('number')[3], '4.5');
        button('Enregistrer').click();
        const request = api.expectOne({ method: 'PUT', url: `${URL}/demo/salon` });
        expect(request.request.body).toEqual({ minTemperature: 15, maxTemperature: 28, maxHumidity: 70, maxDrop: 4.5 });
        request.flush({ card: 'demo', id: 'salon', ...request.request.body as object });
        await wait(1);
        await answer();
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
        expect(request.request.body).toEqual({ minTemperature: 15, maxTemperature: 32.5, maxHumidity: 70, maxDrop: null });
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
            'Carte « entree » : ne répond plus, depuis 45 min.', 'Injoignables : Plafonnier (Entrée), Applique.'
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

    it('une prise oubliée se dit dans Lumos, sans rien à oublier ni à arrêter ; la durée se règle et se coupe', async () => {
        const prises = [{ card: 'demo', id: 'ventilateur', name: 'Ventilateur', room: 'Salon', kind: 'fan', isActive: true, wanted: null, isOnline: true, running: null }];
        await open('/lumos');
        await answer([PRISE, { ...PRISE, id: 'brasseur', name: 'Brasseur', room: null, detail: 'à la voix', isAtLeast: true }, CARTE]);
        await answerLamps(prises);
        expect(text('nav a[href$=lumos] .badge')).toEqual(['3 alertes']);
        expect(text('app-alertes li > p').slice(0, 2)).toEqual([
            'Ventilateur (Salon) : toujours en marche (à la main), depuis 7 h.', 'Brasseur : toujours en marche (à la voix), depuis au moins 7 h.'
        ]);
        expect(text('app-alertes button')).toEqual(['Oublier cette carte']);

        const field = (type: string) => page.querySelector<HTMLInputElement>(`app-oubli input[type=${type}]`)!;
        const save = () => page.querySelector<HTMLButtonElement>('app-oubli button')!;
        expect(text('app-oubli summary')).toEqual(['Prises oubliées prévenir après 6 h']);
        for (const wrong of ['', '0', '73', '1.5']) {
            await write(field('number'), wrong);
            expect(save().disabled, wrong).toBe(true);
        }
        await write(field('number'), '12');
        await wait(9_990);
        await answerLamps(prises);
        await answer([PRISE]);
        expect(field('number').value, 'une relecture n’efface pas ce qui est écrit').toBe('12');
        save().click();
        const request = api.expectOne({ method: 'PUT', url: `${URL}/prises` });
        expect(request.request.body).toEqual({ hours: 12 });
        request.flush({ hours: 12 });
        await wait(1);
        await answer([], SEUILS, 12);
        expect([text('app-oubli summary'), text('app-oubli [role=status]'), text('app-alertes li')]).toEqual([['Prises oubliées prévenir après 12 h'], ['Durée enregistrée.'], []]);

        await write(field('checkbox'), false);
        expect(field('number').disabled).toBe(true);
        save().click();
        const off = api.expectOne({ method: 'PUT', url: `${URL}/prises` });
        expect(off.request.body).toEqual({ hours: null });
        off.flush({ hours: null });
        await wait(1);
        await answer([], SEUILS, null);
        expect(text('app-oubli summary')).toEqual(['Prises oubliées ne pas prévenir']);
        await answerLamps(prises);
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

    it("quelqu'un pendant une absence : là, puis passé ; « J'ai vu » l'efface", async () => {
        await open('/capteurs');
        await answer([PASSAGE]);
        await answerPage(SALON);
        expect(text('nav a[href$=capteurs] .badge')).toEqual(['1 alerte']);
        expect(text('app-alertes li p')).toEqual(["Salon : quelqu'un est là, depuis 3 min."]);
        await wait(10_000);
        await answer([{ ...PASSAGE, label: "quelqu'un est passé", until: new Date(Date.now() - 2 * 3_600_000).toISOString() }]);
        expect(text('app-alertes li p')).toEqual(["Salon : quelqu'un est passé, vu la dernière fois il y a 2 h."]);
        await answerPage(SALON);
        button("J'ai vu").click();
        api.expectOne({ method: 'DELETE', url: `${URL}/passages/demo/salon` }).flush(null);
        await wait(1);
        await answer();
        expect(text('app-alertes li')).toEqual([]);
        expect(text('app-alertes [role=status]')).toEqual(['Noté. Une autre visite préviendra encore.']);
        expect(page.querySelector('.badge')).toBeNull();
        await answerPage(SALON);
    });

    // Quand et combien de fois : annonce.service.spec.ts.
    it('dit à voix haute une alerte qui arrive, quelle que soit la page, une fois la case cochée dans Capteurs ; changer de page ne la coupe pas', async () => {
        const said: string[] = [];
        const cancel = vi.fn();
        vi.setSystemTime(new Date(2030, 0, 5, 14));
        sessionStorage.setItem('token', fakeToken({ expiresAt: Date.now() + 3_600_000 }));
        vi.stubGlobal('speechSynthesis', {
            getVoices: () => [{ name: 'Voix du téléphone', lang: 'fr-FR', localService: true }], addEventListener: () => { }, cancel,
            speak: ({ text }: { text: string }) => said.push(text)
        });
        vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(readonly text: string) { } });
        try {
            await open('/capteurs');
            await answer([HUMIDE]);
            await answerPage(SALON);
            const box = page.querySelector<HTMLInputElement>('.aloud input')!;
            expect([box.checked, box.disabled]).toEqual([false, false]);
            box.click();
            await wait(1);
            expect(said.splice(0)).toEqual(['Je dirai les alertes à voix haute.']);
            await open('/journal');
            cancel.mockClear();
            await wait(9_990);
            await answer([HUMIDE, ROBOT]);
            expect(said).toEqual(['Nouvelle alerte.', 'Robot aspirateur, bloqué, brosse coincée.']);
            await open('/mot-de-passe');
            expect(cancel).not.toHaveBeenCalled();
            api.match(({ url }) => url.includes('/journal'));
            // Ni les pages ouvertes en passant.
            api.match(({ url }) => url.endsWith('/capteurs') || url.endsWith('/user/me'));
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('sans voix française sur l’appareil, la case ne se coche pas', async () => {
        await open('/capteurs');
        await answer();
        await answerPage(SALON);
        expect(page.querySelector<HTMLInputElement>('.aloud input')!.disabled).toBe(true);
        expect(text('.aloud p')[0]).toContain("n'a pas de voix française");
    });
});
