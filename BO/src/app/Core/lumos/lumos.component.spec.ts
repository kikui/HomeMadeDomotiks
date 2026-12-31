import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { Lumos, LumosSettings } from '../../Models/lumos.model';
import { Minuterie } from '../../Models/minuterie.model';
import { Prise } from '../../Models/prise.model';

const URL = 'api/v1/lumos';
const TIMERS = 'api/v1/minuteries';
// Délai entre deux ordres à une même lampe.
const GAP = 200;
const PLAFOND: Lumos = { card: 'demo', id: 'plafond', name: 'Plafonnier', room: 'Salon', isActive: false, color: null, brightness: null, wanted: null, isOnline: true };
const BANDE: Lumos = { ...PLAFOND, id: 'bande', name: 'Bande LED', isActive: true, color: '#ffb066', brightness: 60 };
const CHEVET: Lumos = { ...PLAFOND, id: 'chevet', name: 'Lampe de chevet', room: 'Chambre', isActive: true };

// La page dans l'application, avec ses vraies routes ; l'API et l'horloge sont simulées.
describe('Page Lumos', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let token: string;

    const lamp = (name: string) => page.querySelector<HTMLButtonElement>(`[role=switch][aria-label="${name}"]`)!;
    const shown = (name: string) =>
        [lamp(name).getAttribute('aria-checked'), lamp(name).querySelector('.status')!.textContent];
    const field = (label: string) => page.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    const level = () => [field('Intensité : Bande LED').value, page.querySelector('.level')!.textContent];
    const alert = () => page.querySelector('[role=alert]')?.textContent ?? null;

    async function wait(ms: number) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function set(label: string, value: string) {
        field(label).value = value;
        field(label).dispatchEvent(new Event('input'));
        await wait(0);
    }

    function expectOrder(id: string, changes: Partial<LumosSettings>) {
        const order = api.expectOne(`${URL}/demo/${id}`);
        expect(order.request.body).toEqual(changes);
        return order;
    }

    // Après un ordre accepté : le délai passe, puis la page se relit (l'horloge simulée ajoute 1 ms à cette relecture).
    async function gap() {
        await wait(GAP);
        await wait(1);
    }

    async function answer(...lumos: Lumos[]) {
        api.expectOne(URL).flush({ lumos });
        await wait(0);
    }

    const list = (name: string) => page.querySelector<HTMLSelectElement>(`select[aria-label="Minuterie : ${name}"]`);
    const cancel = (name: string) => page.querySelector<HTMLButtonElement>(`[aria-label="Annuler la minuterie : ${name}"]`);
    // Ce que la liste montre, fermée.
    const timer = (name: string) => list(name)!.selectedOptions[0].textContent;

    async function choose(name: string, text: string) {
        const select = list(name)!;
        select.value = [...select.options].find(option => option.textContent === text)!.value;
        select.dispatchEvent(new Event('change'));
        await wait(0);
    }

    async function answerWith(minuteries: Minuterie[], ...lumos: Lumos[]) {
        api.expectOne(URL).flush({ lumos, minuteries });
        await wait(0);
    }

    async function setHidden(hidden: boolean) {
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
        document.dispatchEvent(new Event('visibilitychange'));
        await wait(0);
    }

    beforeEach(async () => {
        vi.useFakeTimers();
        sessionStorage.clear();
        localStorage.clear();
        token = fakeToken({ expiresAt: Date.now() + 3_600_000 });
        sessionStorage.setItem('token', token);
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes)
            ]
        });
        api = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(AppComponent);
        page = fixture.nativeElement;
        TestBed.inject(Router).navigateByUrl('/lumos');
        await wait(10);
    });

    afterEach(() => {
        fixture.destroy();
        vi.restoreAllMocks();
        vi.useRealTimers();
        api.verify();
    });

    it('demande les lampes avec le jeton et les range par pièce', async () => {
        expect(page.textContent).toContain('Chargement');
        const request = api.expectOne(URL);
        expect(request.request.headers.get('Authorization')).toBe(`Bearer ${token}`);
        request.flush({ lumos: [
            { ...PLAFOND, id: 'spot', name: 'Spot', room: null }, PLAFOND, CHEVET, { ...PLAFOND, card: 'autre', name: 'Lampadaire', room: 'salon' }
        ] });
        await wait(0);

        expect([...page.querySelectorAll('h2')].map(h => h.textContent)).toEqual(['Chambre', 'Salon', 'Sans pièce']);
        expect([...page.querySelectorAll('section')].map(section => section.querySelectorAll('[role=switch]').length)).toEqual([1, 2, 1]);
        // Une pièce d'une seule lampe a déjà son interrupteur ; les lampes sans pièce ne vont pas ensemble.
        expect([...page.querySelectorAll('.room button')].map(b => b.getAttribute('aria-label'))).toEqual(['Tout allumer : Salon', 'Tout éteindre : Salon']);
        expect(shown('Plafonnier')).toEqual(['false', 'Éteinte']);
        expect(shown('Lampe de chevet')).toEqual(['true', 'Allumée']);
        expect(alert()).toBeNull();
    });

    it("allume : l'ordre part, puis la carte le confirme", async () => {
        await answer(PLAFOND, CHEVET);
        lamp('Plafonnier').click();
        await wait(0);
        expect(shown('Plafonnier')).toEqual(['true', 'Allumage…']);

        const order = api.expectOne(`${URL}/demo/plafond`);
        expect(order.request.method).toBe('PUT');
        expect(order.request.body).toEqual({ isActive: true });
        order.flush({ ...PLAFOND, wanted: { isActive: true } });
        await gap();
        await answer({ ...PLAFOND, wanted: { isActive: true } }, CHEVET);
        expect(shown('Plafonnier')).toEqual(['true', 'Allumage…']);

        await wait(1000);
        await answer({ ...PLAFOND, isActive: true }, CHEVET);
        expect(shown('Plafonnier')).toEqual(['true', 'Allumée']);
    });

    it('éteint', async () => {
        await answer(CHEVET);
        lamp('Lampe de chevet').click();
        await wait(0);
        expect(shown('Lampe de chevet')).toEqual(['false', 'Extinction…']);
        const order = api.expectOne(`${URL}/demo/chevet`);
        expect(order.request.body).toEqual({ isActive: false });
        order.flush({ ...CHEVET, wanted: { isActive: false } });
        await gap();
        await answer({ ...CHEVET, isActive: false });
        expect(shown('Lampe de chevet')).toEqual(['false', 'Éteinte']);
    });

    it("deux appuis de suite n'envoient qu'un ordre, une lecture partie avant lui est abandonnée", async () => {
        await answer(PLAFOND);
        await wait(1000);
        const stale = api.expectOne(URL);
        lamp('Plafonnier').click();
        lamp('Plafonnier').click();
        api.expectOne(`${URL}/demo/plafond`).flush({ ...PLAFOND, wanted: { isActive: true } });
        await gap();
        expect(stale.cancelled).toBe(true);
        await answer({ ...PLAFOND, isActive: true });
        expect(shown('Plafonnier')).toEqual(['true', 'Allumée']);
    });

    it('éteint puis allume toute la pièce, sans toucher aux autres', async () => {
        const all = (name: string) => page.querySelector<HTMLButtonElement>(`[aria-label="Tout ${name} : Salon"]`)!;
        await answer(PLAFOND, BANDE, CHEVET);
        // Le plafonnier est déjà éteint : un seul ordre.
        all('éteindre').click();
        await wait(0);
        expect(shown('Bande LED')).toEqual(['false', 'Extinction…']);
        expect(all('éteindre').getAttribute('aria-disabled')).toBe('true');
        all('éteindre').click();
        expectOrder('bande', { isActive: false }).flush({ ...BANDE, wanted: { isActive: false } });
        await gap();
        await answer(PLAFOND, { ...BANDE, isActive: false }, CHEVET);

        all('allumer').click();
        await wait(0);
        expect([shown('Plafonnier')[0], shown('Bande LED')[0]]).toEqual(['true', 'true']);
        expectOrder('plafond', { isActive: true }).flush({ ...PLAFOND, wanted: { isActive: true } });
        expectOrder('bande', { isActive: true }).flush({ ...BANDE, isActive: false, wanted: { isActive: true } });
        await gap();
        await answer({ ...PLAFOND, isActive: true }, BANDE, CHEVET);
        expect(all('allumer').getAttribute('aria-disabled')).toBe('true');
    });

    it("pièce à deux cartes, dont une hors ligne : la commande l'épargne et la page le dit", async () => {
        const silent = { ...PLAFOND, card: 'autre', id: 'spot', name: 'Spot', isOnline: false };
        await answer(PLAFOND, silent);
        expect(page.querySelector('.offline')).toBeNull();
        expect(shown('Spot')).toEqual(['false', 'Éteinte, hors ligne']);
        page.querySelector<HTMLButtonElement>('[aria-label="Tout allumer : Salon"]')!.click();
        expectOrder('plafond', { isActive: true }).flush({ ...PLAFOND, wanted: { isActive: true } });
        api.expectNone(`${URL}/autre/spot`);
        await gap();
        await answer(PLAFOND, silent);
    });

    it("minuterie d'une lampe : choisir, voir le temps qui reste, en changer, annuler", async () => {
        const [demandee, bientot] = [30, 1].map(minutesLeft => ({ id: 'm1', lamp: { card: 'demo', id: 'chevet' }, room: null, plug: null, minutesLeft }));
        await answer(PLAFOND, CHEVET);
        // Rien à éteindre : pas de minuterie.
        expect(list('Plafonnier')).toBeNull();
        expect([timer('Lampe de chevet'), cancel('Lampe de chevet')]).toEqual(['Éteindre dans…', null]);

        await choose('Lampe de chevet', 'dans 30 min');
        const start = api.expectOne(TIMERS);
        expect([start.request.method, start.request.body]).toEqual(['POST', { lamp: { card: 'demo', id: 'chevet' }, room: null, plug: null, minutes: 30 }]);
        start.flush(demandee);
        await wait(1);
        await answerWith([demandee], PLAFOND, CHEVET);
        expect(timer('Lampe de chevet')).toBe("S'éteint dans 30 min");
        await wait(1000);
        await answerWith([bientot], PLAFOND, CHEVET);
        expect(timer('Lampe de chevet')).toBe("S'éteint dans 1 min");

        await choose('Lampe de chevet', 'dans 1 h 30');
        const again = api.expectOne(TIMERS);
        expect(again.request.body.minutes).toBe(90);
        again.flush({ ...demandee, id: 'm2', minutesLeft: 90 });
        await wait(1);
        await answerWith([{ ...demandee, id: 'm2', minutesLeft: 65 }], PLAFOND, CHEVET);
        expect(timer('Lampe de chevet')).toBe("S'éteint dans 1 h 05");

        cancel('Lampe de chevet')!.click();
        const stop = api.expectOne(`${TIMERS}/m2`);
        expect(stop.request.method).toBe('DELETE');
        stop.flush(null);
        await wait(1);
        await answerWith([], PLAFOND, CHEVET);
        expect([timer('Lampe de chevet'), cancel('Lampe de chevet')]).toEqual(['Éteindre dans…', null]);
    });

    it("minuterie d'une pièce : celle de ses lampes n'est pas la sienne, et l'attente d'une carte se voit", async () => {
        const salon: Minuterie = { id: 'm1', lamp: null, room: 'salon', plug: null, minutesLeft: 0 };
        await answer(PLAFOND, { ...BANDE, isActive: false }, CHEVET);
        expect(list('toute la pièce Salon')).toBeNull();
        await wait(1000);
        await answer(PLAFOND, BANDE, CHEVET);
        // Une seule lampe : la sienne suffit.
        expect(list('toute la pièce Chambre')).toBeNull();
        await choose('toute la pièce Salon', 'dans 1 h');
        const start = api.expectOne(TIMERS);
        expect(start.request.body).toEqual({ lamp: null, room: 'Salon', plug: null, minutes: 60 });
        start.flush(salon);
        await wait(1);
        await answerWith([salon], PLAFOND, BANDE, CHEVET);
        expect([timer('toute la pièce Salon'), timer('Bande LED')]).toEqual(['Attend la carte', 'Éteindre dans…']);
    });

    it('minuterie refusée ou API en panne : la page dit pourquoi et se relit', async () => {
        await answer(CHEVET);
        await choose('Lampe de chevet', 'dans 5 min');
        api.expectOne(TIMERS).flush({ message: 'Déjà éteint', status: 409 }, { status: 409, statusText: 'Conflict' });
        await wait(1);
        await answer(CHEVET);
        expect(alert()).toBe('Minuterie : Déjà éteint');
        await choose('Lampe de chevet', 'dans 5 min');
        api.expectOne(TIMERS).error(new ProgressEvent('error'));
        await wait(1);
        await answer({ ...CHEVET, isOnline: false });
        expect(alert()).toContain("l'API ne répond pas");
        expect(list('Lampe de chevet')!.disabled).toBe(true);
    });

    it('bande LED allumée : montre couleur et intensité ; éteinte ou lampe simple, aucun réglage', async () => {
        await answer(BANDE, CHEVET);
        expect(page.querySelectorAll('.settings').length).toBe(1);
        expect(field('Couleur : Bande LED').value).toBe('#ffb066');
        expect(level()).toEqual(['60', '60 %']);
        await wait(1000);
        await answer({ ...BANDE, isActive: false }, CHEVET);
        expect(page.querySelector('.settings')).toBeNull();
    });

    it("règle la couleur : seul ce réglage part, puis la carte le confirme", async () => {
        await answer(BANDE);
        await set('Couleur : Bande LED', '#0040ff');
        expect(shown('Bande LED')).toEqual(['true', 'Réglage…']);
        expectOrder('bande', { color: '#0040ff' }).flush({ ...BANDE, wanted: { color: '#0040ff' } });
        await gap();
        await answer({ ...BANDE, wanted: { color: '#0040ff' } });
        expect(field('Couleur : Bande LED').value).toBe('#0040ff');
        expect(shown('Bande LED')).toEqual(['true', 'Réglage…']);
        await wait(1000);
        await answer({ ...BANDE, color: '#0040ff' });
        expect(shown('Bande LED')).toEqual(['true', 'Allumée']);
    });

    it("curseur qui glisse : un ordre à la fois, le dernier réglage finit par partir", async () => {
        await answer(BANDE);
        await set('Intensité : Bande LED', '50');
        await set('Intensité : Bande LED', '40');
        await set('Intensité : Bande LED', '30');
        await set('Couleur : Bande LED', '#ff0000');
        expect(level()).toEqual(['30', '30 %']);
        expectOrder('bande', { brightness: 50 }).flush({ ...BANDE, wanted: { brightness: 50 } });
        await wait(GAP - 1);
        api.expectNone(`${URL}/demo/bande`);
        expect(level()).toEqual(['30', '30 %']);
        await wait(1);
        const wanted = { brightness: 30, color: '#ff0000' };
        expectOrder('bande', wanted).flush({ ...BANDE, wanted });
        await gap();
        await answer({ ...BANDE, ...wanted });
        expect(level()).toEqual(['30', '30 %']);
        await wait(500);
        api.expectNone(`${URL}/demo/bande`);
    });

    it("curseur qui glisse, API plus rapide que lui : les ordres restent espacés", async () => {
        await answer(BANDE);
        await set('Intensité : Bande LED', '50');
        expectOrder('bande', { brightness: 50 }).flush({ ...BANDE, wanted: { brightness: 50 } });
        for (const value of ['45', '40', '35']) {
            await set('Intensité : Bande LED', value);
            await wait(50);
            api.expectNone(`${URL}/demo/bande`);
        }
        await wait(50);
        expectOrder('bande', { brightness: 35 }).flush({ ...BANDE, brightness: 50, wanted: { brightness: 35 } });
        await gap();
        await answer({ ...BANDE, brightness: 35 });
        expect(level()).toEqual(['35', '35 %']);
    });

    it("éteindre pendant un réglage n'est pas perdu", async () => {
        await answer(BANDE);
        await set('Intensité : Bande LED', '50');
        lamp('Bande LED').click();
        await wait(0);
        expect(shown('Bande LED')).toEqual(['false', 'Extinction…']);
        expectOrder('bande', { brightness: 50 }).flush({ ...BANDE, wanted: { brightness: 50 } });
        await wait(GAP);
        expectOrder('bande', { isActive: false }).flush({ ...BANDE, wanted: { brightness: 50, isActive: false } });
        await gap();
        await answer({ ...BANDE, isActive: false, brightness: 50 });
        expect(shown('Bande LED')).toEqual(['false', 'Éteinte']);
    });

    it("réglage refusé : le curseur revient à l'état réel et rien d'autre ne part", async () => {
        await answer(BANDE);
        await set('Intensité : Bande LED', '50');
        await set('Intensité : Bande LED', '40');
        expectOrder('bande', { brightness: 50 }).flush('Carte hors ligne', { status: 409, statusText: 'Conflict' });
        await wait(0);
        expect(alert()).toContain('Bande LED : la carte est hors ligne');
        expect(level()).toEqual(['60', '60 %']);
        await answer({ ...BANDE, isOnline: false });
        expect(field('Couleur : Bande LED').disabled).toBe(true);
        expect(field('Intensité : Bande LED').disabled).toBe(true);
        await wait(500);
        api.expectNone(`${URL}/demo/bande`);
    });

    it("suit l'interrupteur mural", async () => {
        await answer(PLAFOND);
        await wait(1000);
        await answer({ ...PLAFOND, isActive: true });
        expect(shown('Plafonnier')).toEqual(['true', 'Allumée']);
    });

    it("ordre refusé : le dit et remet l'état réel ; l'ordre suivant efface le message", async () => {
        await answer(PLAFOND);
        lamp('Plafonnier').click();
        api.expectOne(`${URL}/demo/plafond`).flush('Carte hors ligne', { status: 409, statusText: 'Conflict' });
        await wait(0);
        expect(alert()).toContain('Plafonnier : la carte est hors ligne');
        expect(shown('Plafonnier')).toEqual(['false', 'Éteinte']);
        await answer(PLAFOND);

        lamp('Plafonnier').click();
        await wait(0);
        expect(alert()).toBeNull();
        api.expectOne(`${URL}/demo/plafond`).error(new ProgressEvent('error'));
        await wait(0);
        expect(alert()).toContain("l'ordre n'est pas passé, réessayez");
        await answer(PLAFOND);
    });

    it('carte hors ligne : dernier état connu, sans commande', async () => {
        await answer({ ...CHEVET, isOnline: false });
        expect(page.querySelector('.offline')?.textContent).toContain('Hors ligne');
        expect(shown('Lampe de chevet')).toEqual(['true', 'Allumée']);
        expect(lamp('Lampe de chevet').getAttribute('aria-disabled')).toBe('true');
        lamp('Lampe de chevet').click();
        api.expectNone(`${URL}/demo/chevet`);
    });

    it('API en panne ou muette : garde les lampes sans commande, puis reprend seule', async () => {
        await answer(PLAFOND);
        await wait(1000);
        api.expectOne(URL).error(new ProgressEvent('error'));
        await wait(0);
        expect(alert()).toContain("L'API ne répond pas");
        lamp('Plafonnier').click();
        api.expectNone(`${URL}/demo/plafond`);

        await wait(1000);
        const silent = api.expectOne(URL);
        await wait(5000);
        expect(silent.cancelled).toBe(true);
        await wait(1000);
        await answer(PLAFOND);
        expect(alert()).toBeNull();
        expect(lamp('Plafonnier').getAttribute('aria-disabled')).toBe('false');
    });

    it("aucune carte : le dit au lieu d'une page vide", async () => {
        await answer();
        expect(page.querySelector('.empty')?.textContent).toContain('Aucune lampe');
    });

    it('page cachée : plus aucun appel ; relit tout de suite au retour', async () => {
        await answer(PLAFOND);
        await setHidden(true);
        await wait(10_000);
        api.expectNone(URL);
        await setHidden(false);
        await answer(CHEVET);
        expect(shown('Lampe de chevet')).toEqual(['true', 'Allumée']);
    });

    it('jeton refusé : retour à la connexion, qui ramènera ici', async () => {
        api.expectOne(URL).flush('Invalid Token', { status: 401, statusText: 'Unauthorized' });
        await wait(10);
        api.expectOne('api/v1/user/login/auto').flush('', { status: 403, statusText: 'Forbidden' });
        await wait(10);
        expect(TestBed.inject(Router).url).toBe('/login?returnUrl=%2Flumos');
        await wait(10_000);
        api.expectNone(URL);
    });

    const VENTILATEUR: Prise = { card: 'demo', id: 'ventilateur', name: 'Ventilateur', room: 'Salon', kind: 'fan', isActive: false, wanted: null, isOnline: true, running: null };
    async function answerPrises(...prises: Prise[]) {
        api.expectOne(URL).flush({ lumos: [PLAFOND, BANDE], prises });
        await wait(0);
    }

    it('prises : à part des lampes, allumées d’un appui, « Tout allumer » ne les touche pas', async () => {
        await answerPrises(VENTILATEUR);
        expect(shown('Ventilateur')).toEqual(['false', "À l'arrêt (Salon)"]);
        page.querySelector<HTMLButtonElement>('[aria-label="Tout allumer : Salon"]')!.click();
        await wait(0);
        expectOrder('plafond', { isActive: true }).flush({ ...PLAFOND, wanted: { isActive: true } });
        await gap();
        await answerPrises(VENTILATEUR);

        lamp('Ventilateur').click();
        lamp('Ventilateur').click();
        await wait(0);
        expect(shown('Ventilateur')).toEqual(['true', 'Démarrage… (Salon)']);
        const order = api.expectOne('api/v1/prises/demo/ventilateur');
        expect([order.request.method, order.request.body]).toEqual(['PUT', { isActive: true }]);
        order.flush({ ...VENTILATEUR, wanted: { isActive: true } });
        await wait(1);
        expect(shown('Ventilateur')).toEqual(['true', 'Démarrage… (Salon)']);
        await answerPrises({ ...VENTILATEUR, isActive: true });
        expect(shown('Ventilateur')).toEqual(['true', 'En marche (Salon)']);
    });

    it('prises : pourquoi elle tourne et depuis quand, plus rien dès qu’on l’arrête', async () => {
        const why = () => page.querySelector('.why')?.textContent ?? null;
        await answerPrises(VENTILATEUR);
        expect(why()).toBeNull();
        expect(lamp('Ventilateur').getAttribute('aria-describedby')).toBeNull();
        await wait(1000);
        const enMarche: Prise = { ...VENTILATEUR, isActive: true, running: { by: 'rule', measure: 'humidity', room: 'Chambre', isPaused: false, minutes: 40 } };
        await answerPrises(enMarche);
        expect(shown('Ventilateur')).toEqual(['true', 'En marche (Salon)']);
        expect(why()).toBe('Trop humide, chambre, depuis 40\u00a0min');
        // Lu aussi par un lecteur d'écran, avec l'interrupteur.
        expect(page.querySelector('#' + lamp('Ventilateur').getAttribute('aria-describedby'))!.textContent).toBe(why());

        lamp('Ventilateur').click();
        await wait(0);
        expect(why()).toBeNull();
        api.expectOne('api/v1/prises/demo/ventilateur').flush({ ...enMarche, wanted: { isActive: false } });
        await wait(1);
        expect(why()).toBeNull();
        await answerPrises(VENTILATEUR);
    });

    it('prises : hors ligne, rien ne part ; refusé, la page le dit et revient', async () => {
        await answerPrises({ ...VENTILATEUR, isOnline: false });
        expect(shown('Ventilateur')).toEqual(['false', "À l'arrêt (Salon), hors ligne"]);
        lamp('Ventilateur').click();
        await wait(1000);
        await answerPrises(VENTILATEUR);
        lamp('Ventilateur').click();
        await wait(0);
        api.expectOne('api/v1/prises/demo/ventilateur').flush({ message: 'Carte hors ligne' }, { status: 409, statusText: 'Conflict' });
        await wait(1);
        expect(alert()).toBe("Ventilateur : la carte est hors ligne, l'ordre n'est pas passé.");
        expect(shown('Ventilateur')[0]).toBe('false');
        await answerPrises(VENTILATEUR);
    });

    it("minuterie d'une prise : choisir, voir le temps qui reste, annuler ; à part de sa pièce et d'une lampe du même identifiant", async () => {
        const answerAll = async (prise: Prise, minuteries: Minuterie[]) => {
            api.expectOne(URL).flush({ lumos: [{ ...PLAFOND, isActive: true }, { ...BANDE, id: 'ventilateur' }], prises: [prise], minuteries });
            await wait(0);
        };
        const enMarche: Prise = { ...VENTILATEUR, isActive: true };
        const plug = { card: 'demo', id: 'ventilateur' };
        const minuterie: Minuterie = { id: 'm1', lamp: null, room: null, plug, minutesLeft: 30 };
        // À l'arrêt : rien à éteindre, la liste allume.
        await answerAll(VENTILATEUR, []);
        expect(list('Ventilateur')).toBeNull();
        await wait(1000);
        await answerAll(enMarche, []);
        expect(timer('Ventilateur')).toBe('Éteindre dans…');

        await choose('Ventilateur', 'dans 30 min');
        const demande = api.expectOne(TIMERS);
        expect([demande.request.method, demande.request.body]).toEqual(['POST', { lamp: null, room: null, plug, minutes: 30 }]);
        demande.flush(minuterie);
        await wait(1);
        await answerAll(enMarche, [minuterie]);
        expect(timer('Ventilateur')).toBe("S'éteint dans 30 min");
        expect(['Bande LED', 'Plafonnier', 'toute la pièce Salon'].map(timer)).toEqual(Array(3).fill('Éteindre dans…'));

        cancel('Ventilateur')!.click();
        await wait(0);
        const annulation = api.expectOne(`${TIMERS}/m1`);
        expect(annulation.request.method).toBe('DELETE');
        annulation.flush(null);
        await wait(1);
        await answerAll(enMarche, []);
        expect(cancel('Ventilateur')).toBeNull();

        // La carte se tait à l'heure dite : la page le dit, sans rien laisser commander.
        await wait(1000);
        await answerAll({ ...enMarche, isOnline: false }, [{ ...minuterie, minutesLeft: 0 }]);
        expect([timer('Ventilateur'), list('Ventilateur')!.disabled]).toEqual(['Attend la carte', true]);
    });

    it("prise à l'arrêt : l'allumer pour un temps choisi, en un seul geste, sans perdre la place du clavier", async () => {
        const answerAll = async (prise: Prise, minuteries: Minuterie[]) => {
            api.expectOne(URL).flush({ lumos: [PLAFOND], prises: [prise], minuteries });
            await wait(0);
        };
        const plug = { card: 'demo', id: 'ventilateur' };
        const starting = () => page.querySelector<HTMLSelectElement>('select[aria-label="Allumer pendant : Ventilateur"]');
        await answerAll({ ...VENTILATEUR, isOnline: false }, []);
        expect(starting()!.disabled).toBe(true);
        await wait(1000);
        await answerAll(VENTILATEUR, []);
        // Les lampes n'en ont pas.
        expect(page.querySelectorAll('select[aria-label^="Allumer pendant"]').length).toBe(1);
        const list30 = starting()!;
        expect([list30.disabled, list30.selectedOptions[0].textContent, [...list30.options][4].textContent]).toEqual([false, 'Allumer pendant…', '30 min']);

        list30.focus();
        list30.value = '30';
        list30.dispatchEvent(new Event('change'));
        await wait(0);
        const demande = api.expectOne(TIMERS);
        expect([demande.request.method, demande.request.body]).toEqual(['POST', { lamp: null, room: null, plug, minutes: 30, turnsOn: true }]);
        const minuterie: Minuterie = { id: 'm1', lamp: null, room: null, plug, minutesLeft: 30 };
        demande.flush(minuterie);
        await wait(1);
        await answerAll({ ...VENTILATEUR, wanted: { isActive: true } }, [minuterie]);
        expect([...shown('Ventilateur'), timer('Ventilateur')]).toEqual(['true', 'Démarrage… (Salon)', "S'éteint dans 30 min"]);
        expect(page.ownerDocument.activeElement).toBe(list('Ventilateur'));

        // Arrêtée entre-temps : plus rien à annuler.
        await wait(1000);
        await answerAll(VENTILATEUR, [minuterie]);
        expect([starting()!.selectedOptions[0].textContent, cancel('Ventilateur')]).toEqual(['Allumer pendant…', null]);
    });
});
