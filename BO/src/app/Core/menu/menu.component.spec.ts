import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';

const INFOS = 'api/v1/server/infos';
const LUMOS = 'api/v1/lumos';
const VOIX = 'api/v1/voix';
const AUTO = 'api/v1/user/login/auto';

// Le menu dans l'application, avec ses vraies routes ; l'API et l'horloge sont simulées.
describe('Menu', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let router: Router;

    const link = (label: string) => [...page.querySelectorAll('header a')].find(a => a.textContent?.trim() === label) as HTMLElement;
    const current = () => [...page.querySelectorAll('header [aria-current=page]')].map(a => a.textContent?.trim());
    const logout = () => page.querySelector<HTMLButtonElement>('header button')!;

    async function wait(ms: number) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    // Le serveur veut un mot de passe.
    async function refuseAuto() {
        api.expectOne(AUTO).flush({ message: 'Connexion automatique désactivée' }, { status: 403, statusText: 'Forbidden' });
        await wait(10);
    }

    async function open(url: string) {
        router.navigateByUrl(url);
        await wait(10);
    }

    beforeEach(() => {
        vi.useFakeTimers();
        sessionStorage.clear();
        localStorage.clear();
        sessionStorage.setItem('token', fakeToken({ expiresAt: Date.now() + 3_600_000 }));
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes)
            ]
        });
        api = TestBed.inject(HttpTestingController);
        router = TestBed.inject(Router);
        fixture = TestBed.createComponent(AppComponent);
        page = fixture.nativeElement;
    });

    afterEach(() => {
        fixture.destroy();
        vi.useRealTimers();
        api.verify();
    });

    it("mène d'une page à l'autre et marque la page ouverte", async () => {
        await open('/infos');
        api.expectOne(INFOS).flush({ uptime: 5, database: 'up' });
        expect(current()).toEqual(['Infos']);
        expect(page.querySelector('header .brand')!.textContent).toBe('Maison');
        expect(page.querySelectorAll('header a svg path[d^=M]').length).toBe(page.querySelectorAll('header a').length);
        expect([...page.querySelectorAll('nav a')].map(a => a.textContent?.trim())).toEqual(['Lumos', 'Ambiances', 'Capteurs', 'Règles', 'Robot']);

        link('Lumos').click();
        await wait(10);
        expect(router.url).toBe('/lumos');
        expect(page.querySelector('app-lumos')).not.toBeNull();
        expect(page.querySelector('app-infos')).toBeNull();
        expect(current()).toEqual(['Lumos']);
        api.expectOne(LUMOS).flush({ lumos: [] });
        api.expectOne(VOIX).flush({ isInstalled: false, phrases: [], learned: 0, voices: 0 });

        link('Infos').click();
        await wait(10);
        expect(current()).toEqual(['Infos']);
        api.expectOne(INFOS).flush({ uptime: 5, database: 'up' });
    });

    it('déconnecte : retour à la connexion, plus aucun appel, pages refermées', async () => {
        localStorage.setItem('rememberedEmail', 'membre@exemple.test');
        await open('/lumos');
        const pending = api.expectOne(LUMOS);
        api.expectOne(VOIX);
        logout().click();
        await wait(10);
        await refuseAuto();

        expect(router.url).toBe('/login');
        expect(sessionStorage.getItem('token')).toBeNull();
        expect(pending.cancelled).toBe(true);
        expect(page.querySelector('nav')).toBeNull();
        // « Rester connecté » garde l'e-mail aussi après une déconnexion.
        expect(page.querySelector<HTMLInputElement>('[formControlName=login]')!.value).toBe('membre@exemple.test');

        await open('/lumos');
        expect(router.url).toBe('/login?returnUrl=%2Flumos');
        await wait(60_000);
        api.expectNone(LUMOS);
    });

    it('connexion expirée entre deux pages : retour à la connexion, qui ramènera à la page choisie', async () => {
        await open('/infos');
        api.expectOne(INFOS).flush({ uptime: 5, database: 'up' });
        sessionStorage.setItem('token', fakeToken({ expiresAt: Date.now() - 1 }));
        link('Lumos').click();
        await wait(10);
        await refuseAuto();
        expect(router.url).toBe('/login?returnUrl=%2Flumos');
        api.expectNone(LUMOS);
    });

    it("n'apparaît pas sur la page de connexion", async () => {
        sessionStorage.clear();
        await open('/login');
        await refuseAuto();
        expect(page.querySelector('app-login')).not.toBeNull();
        expect(page.querySelector('nav')).toBeNull();
    });
});
