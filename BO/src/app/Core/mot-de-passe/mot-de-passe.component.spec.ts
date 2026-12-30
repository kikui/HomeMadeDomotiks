import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';

const ME = 'api/v1/user/me';
const CHANGE_URL = 'api/v1/user/u3/password';

// La page dans l'application, avec ses vraies routes et un compte simple ; l'API et l'horloge sont simulées.
describe('Page Mot de passe', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let router: Router;

    const text = (selector: string) => page.querySelector(selector)?.textContent?.trim() ?? null;
    const submit = () => page.querySelector<HTMLButtonElement>('main button[type=submit]')!;
    const field = (label: string) => [...page.querySelectorAll('main label')]
        .find(l => l.querySelector('span')!.textContent === label)!.querySelector('input')!;
    const token = (changes = {}) => fakeToken({ id: 'u3', isAdmin: false, expiresAt: Date.now() + 3_600_000, ...changes });

    async function wait(ms = 0) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function type(label: string, value: string) {
        const input = field(label);
        input.value = value;
        input.dispatchEvent(new Event('input'));
        await wait();
    }

    async function open(url: string, storage = localStorage) {
        storage.setItem('token', token());
        fixture = TestBed.createComponent(AppComponent);
        page = fixture.nativeElement;
        router.navigateByUrl(url);
        await wait(10);
    }

    async function openForm(storage = localStorage) {
        await open('/mot-de-passe', storage);
        api.expectOne(ME).flush({ id: 'u3', email: 'membre@exemple.test', pseudo: 'membre', isAdmin: false });
        await wait();
    }

    async function fill() {
        await type('Mot de passe actuel', 'demo');
        await type('Nouveau mot de passe', 'assez-long');
        submit().click();
        await wait();
    }

    beforeEach(() => {
        vi.useFakeTimers();
        sessionStorage.clear();
        localStorage.clear();
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes)
            ]
        });
        api = TestBed.inject(HttpTestingController);
        router = TestBed.inject(Router);
    });

    afterEach(() => {
        fixture.destroy();
        vi.useRealTimers();
        api.verify();
    });

    it("s'ouvre depuis Infos pour un compte simple, et dit de quel compte il s'agit", async () => {
        await open('/infos');
        api.expectOne('api/v1/server/infos').flush({ uptime: 5, database: 'up' });
        page.querySelector<HTMLElement>('main a[href="/mot-de-passe"]')!.click();
        await wait(10);
        api.expectOne(ME).flush({ id: 'u3', email: 'membre@exemple.test', pseudo: 'membre', isAdmin: false });
        await wait();
        expect(text('form p')).toBe('Compte de membre (membre@exemple.test)');
        expect(page.querySelector<HTMLInputElement>('input[autocomplete=username]')!.value).toBe('membre@exemple.test');
    });

    it("bouton inactif sans l'actuel ou avec un nouveau trop court ; ce qui est tapé se montre à la demande", async () => {
        await openForm();
        await type('Nouveau mot de passe', 'assez-long');
        expect(submit().disabled).toBe(true);
        await type('Mot de passe actuel', 'demo');
        expect(submit().disabled).toBe(false);
        await type('Nouveau mot de passe', 'court');
        expect(submit().disabled).toBe(true);

        expect(field('Mot de passe actuel').type).toBe('password');
        field('Afficher ce que je tape').click();
        await wait();
        expect([field('Mot de passe actuel').type, field('Nouveau mot de passe').type]).toEqual(['text', 'text']);
    });

    it("actuel faux : le dit, garde ce qui est tapé et la connexion", async () => {
        await openForm();
        const before = localStorage.getItem('token');
        await fill();
        api.expectOne(CHANGE_URL)
            .flush({ message: 'Le mot de passe actuel n’est pas le bon.', status: 403 }, { status: 403, statusText: 'Forbidden' });
        await wait();
        expect(text('[role=alert]')).toBe('Le mot de passe actuel n’est pas le bon.');
        expect(field('Nouveau mot de passe').value).toBe('assez-long');
        expect(router.url).toBe('/mot-de-passe');
        expect(localStorage.getItem('token')).toBe(before);
    });

    for (const [name, kept] of [['gardé', true], ['de l’onglet', false]] as const) {
        it(`changé : le jeton neuf remplace l'ancien, ${name}, et le formulaire disparaît`, async () => {
            const [storage, other] = kept ? [localStorage, sessionStorage] : [sessionStorage, localStorage];
            await openForm(storage);
            await fill();
            const request = api.expectOne(CHANGE_URL);
            expect([request.request.method, request.request.body]).toEqual(['PUT', { password: 'assez-long', current: 'demo' }]);
            const fresh = token({ expiresAt: Date.now() + 3_000_000 });
            request.flush({ token: fresh });
            await wait();
            expect(text('[role=status]')).toContain('Votre mot de passe est changé.');
            expect(page.querySelector('form')).toBeNull();
            expect([storage.getItem('token'), other.getItem('token')]).toEqual([fresh, null]);
        });
    }

    it('API en panne : la page reste utilisable et dit de réessayer', async () => {
        await open('/mot-de-passe');
        api.expectOne(ME).error(new ProgressEvent('error'));
        await wait();
        expect(page.querySelector('[role=alert]')).toBeNull();
        await fill();
        api.expectOne(CHANGE_URL).error(new ProgressEvent('error'));
        await wait();
        expect(text('[role=alert]')).toContain('ne répond pas');
        expect(submit().disabled).toBe(false);
    });
});
