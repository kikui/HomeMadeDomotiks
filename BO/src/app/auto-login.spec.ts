import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../testing/fake-token';
import { AppComponent } from './app.component';
import { routes } from './app.routes';
import { authInterceptor } from './auth.interceptor';

const AUTO = 'api/v1/user/login/auto';
const INFOS = 'api/v1/server/infos';
const UP = { uptime: 5, database: 'up' };
const HOUR = 3_600_000;

// L'application entière quand le serveur connecte seul (MAISON_CONNEXION_AUTO) ; l'API et l'horloge sont simulées.
describe('Connexion automatique', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let router: Router;
    // La page de connexion a été dessinée, même un instant.
    let loginSeen: boolean;
    let observer: MutationObserver;

    const token = (name: string, expiresIn = 24 * HOUR) =>
        fakeToken({ id: name, isAdmin: true, isAuto: true, expiresAt: Date.now() + expiresIn });
    const give = (value: string) => api.expectOne(AUTO).flush({ token: value, user: {} });
    const refuse = (url: string) => api.expectOne(url).flush('Unauthorized!', { status: 401, statusText: 'Unauthorized' });
    const form = () => page.querySelector('app-login form');

    async function wait(ms = 10) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function open(url: string) {
        router.navigateByUrl(url);
        await wait();
    }

    beforeEach(() => {
        vi.useFakeTimers();
        sessionStorage.clear();
        localStorage.clear();
        TestBed.configureTestingModule({
            providers: [provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes)]
        });
        api = TestBed.inject(HttpTestingController);
        router = TestBed.inject(Router);
        fixture = TestBed.createComponent(AppComponent);
        page = fixture.nativeElement;
        loginSeen = false;
        observer = new MutationObserver(changes => {
            loginSeen ||= changes.some(c => [...c.addedNodes].some(n => n.nodeName === 'APP-LOGIN'));
        });
        observer.observe(page, { childList: true, subtree: true });
    });

    afterEach(() => {
        observer.disconnect();
        fixture.destroy();
        vi.useRealTimers();
        api.verify();
    });

    it('première ouverture : la page voulue, sans écran de connexion ni « Déconnexion »', async () => {
        for (const [asked, opened] of [['/', '/infos'], ['/infos?jour=1', '/infos?jour=1']]) {
            sessionStorage.clear();
            localStorage.clear();
            await open(asked);
            give(token('a'));
            await wait();
            expect(router.url).toBe(opened);
            api.expectOne(INFOS).flush(UP);
            await wait();
            expect(page.querySelector('app-infos')).not.toBeNull();
            expect(page.querySelector('header button')).toBeNull();
            await open('/voix');
            api.expectOne('api/v1/voix');
        }
        expect(loginSeen).toBe(false);
    });

    it("rouverte avec son jeton : pas de nouvelle demande, l'adresse /login mène aux pages", async () => {
        sessionStorage.setItem('token', token('a'));
        await open('/login');
        expect(router.url).toBe('/infos');
        api.expectOne(INFOS).flush(UP);
        expect(loginSeen).toBe(false);
    });

    it("jeton expiré ou refusé : un nouveau, et l'appel repart sans quitter la page", async () => {
        sessionStorage.setItem('token', token('vieux', -1));
        await open('/infos?jour=1');
        refuse(INFOS);
        const renewed = token('neuf');
        give(renewed);
        const again = api.expectOne(INFOS);
        expect(again.request.headers.get('Authorization')).toBe(`Bearer ${renewed}`);
        again.flush(UP);
        await wait();
        expect(router.url).toBe('/infos?jour=1');
        expect(page.querySelector('.offline')).toBeNull();
        expect(loginSeen).toBe(false);
    });

    it('plusieurs appels refusés ensemble : une seule demande, chacun repart ; un seul nouvel essai par appel', async () => {
        sessionStorage.setItem('token', token('vieux'));
        await open('/lumos');
        refuse('api/v1/lumos');
        refuse('api/v1/voix');
        give(token('neuf'));
        api.expectOne('api/v1/voix').flush({ isInstalled: false, phrases: [], learned: 0, voices: 0 });
        refuse('api/v1/lumos');
        api.expectNone(AUTO);
        await wait();
        expect(router.url).toBe('/lumos');
        expect(loginSeen).toBe(false);
    });

    it("serveur en panne pendant le renouvellement : une panne pour la page, puis tout reprend", async () => {
        sessionStorage.setItem('token', token('vieux'));
        await open('/infos');
        refuse(INFOS);
        api.expectOne(AUTO).error(new ProgressEvent('error'));
        await wait();
        expect(router.url).toBe('/infos');

        await wait(30_000);
        refuse(INFOS);
        give(token('neuf'));
        api.expectOne(INFOS).flush(UP);
        await wait();
        expect(loginSeen).toBe(false);
    });

    it('serveur en panne à la première ouverture : pas de formulaire, puis la page voulue', async () => {
        await open('/infos?jour=1');
        api.expectOne(AUTO).flush('', { status: 502, statusText: 'Bad Gateway' });
        await wait();
        expect(form()).toBeNull();
        expect(page.querySelector('[role=status]')!.textContent).toContain("L'API ne répond pas");

        await wait(3000);
        api.expectOne(AUTO).flush({ message: 'Aucun compte administrateur' }, { status: 409, statusText: 'Conflict' });
        await wait();
        expect(form()).toBeNull();
        expect(page.querySelector('[role=status]')!.textContent).toContain('Aucun compte administrateur');

        await wait(3000);
        give(token('a'));
        await wait();
        expect(router.url).toBe('/infos?jour=1');
        api.expectOne(INFOS).flush(UP);
        await wait(3000);
        api.expectNone(AUTO);
    });

    it('serveur sans réponse, puis qui veut un mot de passe : le formulaire', async () => {
        await open('/infos');
        await wait(5000);
        expect(api.expectOne(AUTO).cancelled).toBe(true);
        expect(form()).toBeNull();

        await wait(3000);
        api.expectOne(AUTO).flush('', { status: 403, statusText: 'Forbidden' });
        await wait();
        expect(form()).not.toBeNull();
        await wait(10_000);
        api.expectNone(AUTO);
    });

    it('connexion automatique retirée du serveur : retour au mot de passe', async () => {
        sessionStorage.setItem('token', token('vieux'));
        await open('/infos');
        refuse(INFOS);
        api.expectOne(AUTO).flush('', { status: 403, statusText: 'Forbidden' });
        await wait();
        api.expectOne(AUTO).flush('', { status: 403, statusText: 'Forbidden' });
        await wait();
        expect(router.url).toBe('/login?returnUrl=%2Finfos');
        expect(form()).not.toBeNull();
        expect(sessionStorage.getItem('token')).toBeNull();
    });

    it('jeton par mot de passe refusé alors que le serveur connecte seul : la page reste, « Déconnexion » part', async () => {
        sessionStorage.setItem('token', fakeToken({ expiresAt: Date.now() + HOUR }));
        await open('/infos');
        expect(page.querySelector('header button')).not.toBeNull();
        refuse(INFOS);
        await wait();
        give(token('a'));
        await wait();
        expect(router.url).toBe('/infos');
        expect(page.querySelector('header button')).toBeNull();
        expect(loginSeen).toBe(false);
        await wait(30_000);
        api.expectOne(INFOS).flush(UP);
    });
});
