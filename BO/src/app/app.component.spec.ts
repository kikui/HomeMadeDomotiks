import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../testing/fake-token';
import { AppComponent } from './app.component';
import { routes } from './app.routes';
import { authInterceptor } from './auth.interceptor';

const AUTO = 'api/v1/user/login/auto';

// L'application entière, avec ses vraies routes ; seule l'API est simulée.
describe('Connexion au back-office', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let router: Router;

    async function open(url: string) {
        fixture = TestBed.createComponent(AppComponent);
        page = fixture.nativeElement;
        const opened = router.navigateByUrl(url);
        await vi.waitFor(() => api.expectOne(AUTO).flush({ message: 'Connexion automatique désactivée' }, { status: 403, statusText: 'Forbidden' }));
        await opened;
        await fixture.whenStable();
    }

    async function fill(email: string, password: string) {
        for (const [name, value] of [['login', email], ['password', password]]) {
            const input = page.querySelector<HTMLInputElement>(`[formControlName=${name}]`)!;
            input.value = value;
            input.dispatchEvent(new Event('input'));
        }
        await fixture.whenStable();
    }

    const submitButton = () => page.querySelector<HTMLButtonElement>('button[type=submit]')!;

    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
        TestBed.configureTestingModule({
            providers: [provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes)]
        });
        api = TestBed.inject(HttpTestingController);
        router = TestBed.inject(Router);
    });

    afterEach(() => api.verify());

    it("s'ouvre sur la page de connexion, bouton inactif tant que rien n'est saisi", async () => {
        await open('/');
        expect(router.url).toBe('/login');
        expect(submitButton().disabled).toBe(true);
    });

    it('une adresse inconnue mène à la connexion', async () => {
        await open('/nimporte/quoi');
        expect(router.url).toBe('/login');
    });

    it('connecte puis ouvre la page demandée au départ', async () => {
        await open('/infos?jour=1');
        expect(page.querySelector('app-login')).not.toBeNull();

        await fill('membre@exemple.test', 'demo');
        submitButton().click();
        const request = api.expectOne('api/v1/user/login');
        expect(request.request.body).toEqual({ email: 'membre@exemple.test', password: 'demo', remember: true });
        request.flush({ token: fakeToken({ expiresAt: Date.now() + 60_000 }), user: {} });
        await vi.waitFor(() => api.expectOne('api/v1/server/infos').flush({ uptime: 5, database: 'up' }));
        await fixture.whenStable();

        expect(router.url).toBe('/infos?jour=1');
        expect(page.querySelector('app-infos')).not.toBeNull();
        expect(localStorage.getItem('rememberedEmail')).toBe('membre@exemple.test');
    });

    it('distingue un mauvais mot de passe d\'une API en panne', async () => {
        await open('/login');
        await fill('membre@exemple.test', 'faux');

        submitButton().click();
        api.expectOne('api/v1/user/login').flush('Email or Password is wrong', { status: 400, statusText: 'Bad Request' });
        await fixture.whenStable();
        expect(page.querySelector('[role=alert]')?.textContent).toContain('vérifier vos informations');

        submitButton().click();
        api.expectOne('api/v1/user/login').error(new ProgressEvent('error'));
        await fixture.whenStable();
        expect(page.querySelector('[role=alert]')?.textContent).toContain('ne répond pas');
        expect(router.url).toBe('/login');
    });

    it("« Rester connecté » garde l'e-mail et le remet au retour", async () => {
        localStorage.setItem('rememberedEmail', 'membre@exemple.test');
        await open('/login');
        expect(page.querySelector<HTMLInputElement>('[formControlName=login]')!.value).toBe('membre@exemple.test');

        await fill('admin@exemple.test', 'demo');
        submitButton().click();
        api.expectOne('api/v1/user/login').flush('', { status: 400, statusText: 'Bad Request' });
        expect(localStorage.getItem('rememberedEmail')).toBe('admin@exemple.test');
        expect(JSON.stringify(localStorage)).not.toContain('demo');
    });

    it("l'œil affiche puis cache le mot de passe", async () => {
        await open('/login');
        const input = page.querySelector<HTMLInputElement>('[formControlName=password]')!;
        const eye = page.querySelector<HTMLButtonElement>('button[matSuffix]')!;
        expect(input.type).toBe('password');
        eye.click();
        await fixture.whenStable();
        expect(input.type).toBe('text');
    });
});
