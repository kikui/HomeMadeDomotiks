import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { Lumos } from '../../Models/lumos.model';

const URL = '/api/v1/lumos';
const PLAFOND: Lumos = { card: 'demo', id: 'plafond', name: 'Plafonnier', isActive: false, wanted: null, isOnline: true };
const CHEVET: Lumos = { ...PLAFOND, id: 'chevet', name: 'Lampe de chevet', isActive: true };

// La page dans l'application, avec ses vraies routes ; l'API et l'horloge sont simulées.
describe('Page Lumos', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let token: string;

    const lamp = (name: string) => page.querySelector<HTMLButtonElement>(`[role=switch][aria-label="${name}"]`)!;
    const shown = (name: string) =>
        [lamp(name).getAttribute('aria-checked'), lamp(name).querySelector('.status')!.textContent];
    const alert = () => page.querySelector('[role=alert]')?.textContent ?? null;

    async function wait(ms: number) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function answer(...lumos: Lumos[]) {
        api.expectOne(URL).flush({ lumos });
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

    it('demande les lampes avec le jeton et les range par carte', async () => {
        expect(page.textContent).toContain('Chargement');
        const request = api.expectOne(URL);
        expect(request.request.headers.get('Authorization')).toBe(`Bearer ${token}`);
        request.flush({ lumos: [PLAFOND, CHEVET, { ...PLAFOND, card: 'salon', name: 'Lampadaire' }] });
        await wait(0);

        expect([...page.querySelectorAll('h2')].map(h => h.textContent)).toEqual(['Carte demo', 'Carte salon']);
        expect(page.querySelectorAll('section')[0].querySelectorAll('[role=switch]').length).toBe(2);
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
        order.flush({ ...PLAFOND, wanted: true });
        await wait(0);
        await answer({ ...PLAFOND, wanted: true }, CHEVET);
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
        order.flush({ ...CHEVET, wanted: false });
        await wait(0);
        await answer({ ...CHEVET, isActive: false });
        expect(shown('Lampe de chevet')).toEqual(['false', 'Éteinte']);
    });

    it("deux appuis de suite n'envoient qu'un ordre, une lecture partie avant lui est abandonnée", async () => {
        await answer(PLAFOND);
        await wait(1000);
        const stale = api.expectOne(URL);
        lamp('Plafonnier').click();
        lamp('Plafonnier').click();
        api.expectOne(`${URL}/demo/plafond`).flush({ ...PLAFOND, wanted: true });
        await wait(0);
        expect(stale.cancelled).toBe(true);
        await answer({ ...PLAFOND, isActive: true });
        expect(shown('Plafonnier')).toEqual(['true', 'Allumée']);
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
        expect(TestBed.inject(Router).url).toBe('/login?returnUrl=%2Flumos');
        await wait(10_000);
        api.expectNone(URL);
    });
});
