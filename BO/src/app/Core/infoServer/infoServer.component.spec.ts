import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { formatUptime } from './uptime';

const URL = 'api/v1/server/infos';

// La page dans l'application, avec ses vraies routes ; l'API et l'horloge sont simulées.
describe('Page Infos serveur', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let token: string;

    const text = (selector: string) => page.querySelector(selector)?.textContent?.trim();
    const button = () => page.querySelector<HTMLButtonElement>('main button')!;

    async function wait(ms: number) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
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
        TestBed.inject(Router).navigateByUrl('/infos');
        await wait(10);
    });

    afterEach(() => {
        fixture.destroy();
        vi.useRealTimers();
        api.verify();
    });

    it('demande les infos avec le jeton et les affiche', async () => {
        expect(page.textContent).toContain('Chargement');
        const request = api.expectOne(URL);
        expect(request.request.headers.get('Authorization')).toBe(`Bearer ${token}`);
        request.flush({ uptime: 273_900, database: 'up' });
        await wait(0);

        expect(text('.uptime')).toBe('3 j 4 h 5 min');
        expect(text('.database')).toBe('Connectée');
        expect(text('.read-at')).toMatch(/^Relevé à \d\d:\d\d:\d\d$/);
        expect(page.querySelector('[role=alert]')).toBeNull();
    });

    it('dit que la base est injoignable', async () => {
        api.expectOne(URL).flush({ uptime: 5, database: 'down' });
        await wait(0);
        expect(text('.database')).toBe('Injoignable');
        expect(page.querySelector('.database.down')).not.toBeNull();
    });

    it("API en panne : garde les derniers chiffres, réessaie seule puis retire l'alerte", async () => {
        api.expectOne(URL).flush({ uptime: 60, database: 'up' });
        await wait(30_000);
        api.expectOne(URL).error(new ProgressEvent('error'));
        await wait(0);
        expect(text('[role=alert]')).toContain('ne répond pas');
        expect(text('.old .uptime')).toBe('1 min');

        await wait(30_000);
        api.expectOne(URL).flush({ uptime: 120, database: 'up' });
        await wait(0);
        expect(page.querySelector('[role=alert]')).toBeNull();
        expect(text('.uptime')).toBe('2 min');
    });

    it("« Actualiser » relit tout de suite, sans doubler l'appel en cours", async () => {
        expect(button().disabled).toBe(true);
        api.expectOne(URL).flush({ uptime: 60, database: 'up' });
        await wait(0);
        button().click();
        await wait(0);
        expect(button().disabled).toBe(true);
        await wait(30_000);
        api.expectOne(URL).flush({ uptime: 180, database: 'up' });
        await wait(0);
        expect(text('.uptime')).toBe('3 min');
    });

    it('jeton refusé : retour à la connexion, qui ramènera ici, et plus aucun appel', async () => {
        api.expectOne(URL).flush('Invalid Token', { status: 401, statusText: 'Unauthorized' });
        await wait(10);
        api.expectOne('api/v1/user/login/auto').flush('', { status: 403, statusText: 'Forbidden' });
        await wait(10);
        expect(TestBed.inject(Router).url).toBe('/login?returnUrl=%2Finfos');
        expect(sessionStorage.getItem('token')).toBeNull();
        await wait(60_000);
        api.expectNone(URL);
    });
});

describe('formatUptime', () => {
    it('passe des secondes aux jours', () => {
        const cases: [number, string][] = [
            [0, '0 s'], [59.9, '59 s'], [60, '1 min'], [3600, '1 h'], [3660, '1 h 1 min'],
            [86_400, '1 j'], [90_000, '1 j 1 h'], [86_460, '1 j 1 min']
        ];
        for (const [seconds, expected] of cases) expect(formatUptime(seconds)).toBe(expected);
    });
});
