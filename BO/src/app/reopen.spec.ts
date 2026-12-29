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
const ROBOT = 'api/v1/robot';
const HOUR = 3_600_000;

// L'application installée, fermée puis rouverte : sessionStorage se vide, localStorage reste.
describe("Réouverture de l'application", () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let router: Router;

    const token = (expiresIn = 24 * HOUR) => fakeToken({ expiresAt: Date.now() + expiresIn });
    const form = () => page.querySelector('app-login form');
    const passwordWanted = () => api.expectOne(AUTO).flush('', { status: 403, statusText: 'Forbidden' });

    async function wait(ms = 10) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function open(url: string) {
        router.navigateByUrl(url);
        await wait();
    }

    function launch() {
        TestBed.configureTestingModule({
            providers: [provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes)]
        });
        api = TestBed.inject(HttpTestingController);
        router = TestBed.inject(Router);
        fixture = TestBed.createComponent(AppComponent);
        page = fixture.nativeElement;
    }

    // L'adresse d'ouverture est celle du manifeste : « ./ ».
    async function reopen() {
        fixture.destroy();
        TestBed.resetTestingModule();
        sessionStorage.clear();
        launch();
        await open('/');
    }

    async function logIn(remember: boolean) {
        for (const [name, value] of [['login', 'membre@exemple.test'], ['password', 'demo']]) {
            const input = page.querySelector<HTMLInputElement>(`[formControlName=${name}]`)!;
            input.value = value;
            input.dispatchEvent(new Event('input'));
        }
        const box = page.querySelector<HTMLInputElement>('mat-checkbox input')!;
        expect(box.checked).toBe(true);
        if (!remember) box.click();
        await wait();
        page.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
        const request = api.expectOne('api/v1/user/login');
        expect(request.request.body.remember).toBe(remember);
        request.flush({ token: token(), user: {} });
        await wait();
    }

    beforeEach(() => {
        vi.useFakeTimers();
        sessionStorage.clear();
        localStorage.clear();
        launch();
    });

    afterEach(() => {
        fixture.destroy();
        vi.useRealTimers();
        sessionStorage.clear();
        localStorage.clear();
    });

    it('« Rester connecté » : la dernière page, sans mot de passe ni question au serveur', async () => {
        await open('/');
        passwordWanted();
        await wait();
        await logIn(true);
        expect(router.url).toBe('/infos');
        await open('/robot');

        await reopen();
        expect(router.url).toBe('/robot');
        api.expectOne(ROBOT);
        api.expectNone(AUTO);
        expect(form()).toBeNull();
    });

    it('case décochée : la connexion part avec l\'application, la dernière page reste', async () => {
        await open('/robot');
        passwordWanted();
        await wait();
        await logIn(false);
        expect(router.url).toBe('/robot');
        expect(localStorage.getItem('token')).toBeNull();

        await reopen();
        passwordWanted();
        await wait();
        expect(form()).not.toBeNull();
        await logIn(true);
        expect(router.url).toBe('/robot');
    });

    it('serveur qui connecte seul : la dernière page aussi', async () => {
        localStorage.setItem('lastPage', '/robot');
        await open('/');
        api.expectOne(AUTO).flush({ token: fakeToken({ isAuto: true, expiresAt: Date.now() + HOUR }), user: {} });
        await wait();
        expect(router.url).toBe('/robot');

        await reopen();
        expect(router.url).toBe('/robot');
        api.expectNone(AUTO);
    });

    it('jeton gardé mais expiré : le mot de passe, puis la dernière page', async () => {
        localStorage.setItem('token', token(-1));
        localStorage.setItem('lastPage', '/robot');
        await open('/');
        passwordWanted();
        await wait();
        await logIn(true);
        expect(router.url).toBe('/robot');
    });

    it('dernière page disparue ou illisible : la première page, sans tourner en rond', async () => {
        localStorage.setItem('token', token());
        for (const old of ['/karma', '/login', '//exemple.test', 'x']) {
            localStorage.setItem('lastPage', old);
            await open('/login');
            expect(router.url).toBe('/infos');
            await open('/voix');
        }
    });

    it('déconnexion : rien ne reconnecte à la réouverture', async () => {
        localStorage.setItem('token', token());
        await open('/infos');
        page.querySelector<HTMLButtonElement>('header button')!.click();
        await wait();
        passwordWanted();
        await wait();
        expect(form()).not.toBeNull();
        expect(localStorage.getItem('lastPage')).toBe('/infos');

        await reopen();
        passwordWanted();
        await wait();
        expect(form()).not.toBeNull();
    });

    it('déconnexion dans un autre onglet : retour à la connexion au prochain appel', async () => {
        localStorage.setItem('token', token());
        await open('/infos');
        api.expectOne(INFOS).flush({ uptime: 5, database: 'up' });
        await wait();
        localStorage.removeItem('token');
        await wait(30_000);
        const next = api.expectOne(INFOS);
        expect(next.request.headers.has('Authorization')).toBe(false);
        next.flush('Access Denied', { status: 401, statusText: 'Unauthorized' });
        await wait();
        passwordWanted();
        await wait();
        expect(router.url).toBe('/login?returnUrl=%2Finfos');
        expect(form()).not.toBeNull();
    });

    it("un jeton d'onglet refusé n'efface pas celui que l'application garde", async () => {
        const kept = token(48 * HOUR);
        localStorage.setItem('token', kept);
        sessionStorage.setItem('token', token());
        await open('/infos');
        api.expectOne(INFOS).flush('', { status: 401, statusText: 'Unauthorized' });
        await wait();
        expect(sessionStorage.getItem('token')).toBeNull();
        expect(localStorage.getItem('token')).toBe(kept);
        expect(router.url).toBe('/infos');
    });
});
