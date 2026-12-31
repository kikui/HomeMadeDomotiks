import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { RetourService } from '../../Services/retour.service';
import { VoixService } from '../../Services/voix.service';

const ABSENCE = 'api/v1/absence';
const RESUME = 'api/v1/absence/resume';
const INFOS = 'api/v1/server/infos';
const MARDI = '2030-01-15T11:07:00.000Z';
const JEUDI = '2030-01-17T17:30:00.000Z';
const TEXTE = 'Pendant la dernière absence, mardi 15 janvier de 12 h à 12 h 07 : 1 ligne au journal.\n12 h – Porte verrouillée (au départ).';

// Le résumé dans l'application, avec le vrai service ; l'API et l'horloge sont simulées.
describe("Retour d'absence", () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;

    const shown = () => page.querySelector('app-retour section p')?.textContent ?? null;
    const close = () => {
        page.querySelector<HTMLButtonElement>('app-retour button')!.click();
        fixture.detectChanges();
    };

    async function wait(ms: number) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function back(backAt: string | null) {
        api.expectOne(ABSENCE).flush({ backAt });
        await wait(1);
    }

    async function tell(backAt: string | null, text: string | null = TEXTE) {
        api.expectOne(RESUME).flush({ backAt, text });
        await wait(1);
    }

    // Ouvre l'application ; la page Infos est la plus sobre.
    async function start(id = 'a') {
        sessionStorage.setItem('token', fakeToken({ id, expiresAt: Date.now() + 3_600_000 }));
        fixture = TestBed.createComponent(AppComponent);
        page = fixture.nativeElement;
        TestBed.inject(Router).navigateByUrl('/infos');
        await wait(10);
        api.expectOne(INFOS).flush({ uptime: 5, database: 'up' });
        await wait(1);
    }

    beforeEach(() => {
        vi.useFakeTimers();
        sessionStorage.clear();
        localStorage.clear();
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes),
                { provide: RetourService, useClass: RetourService }
            ]
        });
        api = TestBed.inject(HttpTestingController);
    });

    afterEach(() => {
        // La page Infos se relit de son côté.
        api.match(INFOS);
        fixture.destroy();
        vi.useRealTimers();
        api.verify();
    });

    it('montre le résumé, demandé une seule fois, et le referme pour de bon', async () => {
        await start();
        await back(MARDI);
        await tell(MARDI);
        expect(shown()).toBe(TEXTE);
        expect(page.querySelector('app-retour a')!.getAttribute('href')).toBe('/journal');
        await wait(10_000);
        await back(MARDI);
        expect(shown()).toBe(TEXTE);

        close();
        expect(shown()).toBeNull();
        await wait(10_000);
        await back(MARDI);
        expect(shown()).toBeNull();

        // Rouverte sur le même appareil : toujours fermé. Une autre absence a son propre résumé.
        fixture.destroy();
        await start();
        await back(MARDI);
        expect(shown()).toBeNull();
        await wait(10_000);
        await back(JEUDI);
        await tell(JEUDI, 'Autre absence');
        expect(shown()).toBe('Autre absence');
    });

    it('ne montre rien sans retour récent, et s’efface quand quelqu’un repart', async () => {
        await start();
        await back(null);
        expect(shown()).toBeNull();
        await wait(10_000);
        await back(MARDI);
        // Reparti entre les deux lectures.
        await tell(null, null);
        expect(shown()).toBeNull();
        await wait(10_000);
        await back(MARDI);
        await tell(MARDI);
        expect(shown()).toBe(TEXTE);
        await wait(10_000);
        await back(null);
        expect(shown()).toBeNull();
    });

    it('fermé pendant une lecture, il ne revient pas', async () => {
        await start();
        await back(MARDI);
        await tell(MARDI);
        await wait(10_000);
        const reading = api.expectOne(ABSENCE);
        close();
        reading.flush({ backAt: MARDI });
        await wait(1);
        expect(shown()).toBeNull();
    });

    it('fermé par un compte, il reste à lire pour un autre sur le même appareil', async () => {
        await start('a');
        await back(MARDI);
        await tell(MARDI);
        close();
        fixture.destroy();
        await start('b');
        await back(MARDI);
        await tell(MARDI, 'Pour le compte b');
        expect(shown()).toBe('Pour le compte b');
        // Déconnecté : rien ne reste pour le suivant.
        fixture.destroy();
        expect(TestBed.inject(RetourService).shown()).toBeNull();
    });

    it('relit aussitôt après « je suis rentré » à la voix ; une panne garde ce qui est montré', async () => {
        await start();
        await back(null);
        TestBed.inject(VoixService).ordered.next();
        await wait(1);
        await back(MARDI);
        api.expectOne(RESUME).error(new ProgressEvent('error'));
        await wait(10_000);
        expect(shown()).toBeNull();
        await back(MARDI);
        await tell(MARDI);
        await wait(10_000);
        api.expectOne(ABSENCE).error(new ProgressEvent('error'));
        await wait(1);
        expect(shown()).toBe(TEXTE);
    });
});
