import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { Robot } from '../../Models/robot.model';

const URL = 'api/v1/robot';
const BASE: Robot = { name: 'Robot aspirateur', isSimulated: true, status: 'docked', battery: 100, problem: null, isOnline: true };

// La page dans l'application, avec ses vraies routes ; l'API et l'horloge sont simulées.
describe('Page Robot', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;

    const text = (selector: string) => page.querySelector(selector)?.textContent?.trim() ?? null;
    const buttons = () => [...page.querySelectorAll<HTMLButtonElement>('main button')];
    const active = () => buttons().filter(b => b.getAttribute('aria-disabled') !== 'true').map(b => b.textContent!.trim());

    async function wait(ms = 0) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function press(label: string) {
        buttons().find(b => b.textContent!.trim() === label)!.click();
        await wait();
    }

    async function answer(changes: Partial<Robot> = {}) {
        api.expectOne(URL).flush({ ...BASE, ...changes });
        await wait();
    }

    beforeEach(async () => {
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
        fixture = TestBed.createComponent(AppComponent);
        page = fixture.nativeElement;
        TestBed.inject(Router).navigateByUrl('/robot');
        await wait(10);
    });

    afterEach(() => {
        fixture.destroy();
        vi.useRealTimers();
        api.verify();
    });

    it('montre son état et sa batterie, et ne propose que les ordres utiles', async () => {
        expect(page.textContent).toContain('Chargement');
        await answer();
        expect(text('h2')).toContain('simulé');
        const seen = [[text('.status'), active()]];
        for (const changes of [
            { status: 'cleaning', battery: 80 }, { status: 'returning', battery: 14 }, { status: 'docked', battery: 14 }, { status: 'idle', battery: 60 }
        ] as Partial<Robot>[]) {
            await wait(5000);
            await answer(changes);
            seen.push([text('.status'), active()]);
            expect(page.querySelector('[role=meter]')!.getAttribute('aria-valuenow')).toBe(String(changes.battery));
            expect(text('.level')).toBe(`${changes.battery} %`);
            expect(page.querySelector('.low') !== null).toBe(changes.battery === 14);
        }
        expect(seen).toEqual([
            ['Sur sa base', ['Lancer']],
            ['Nettoie', ['Arrêter', 'Renvoyer à la base']],
            ['Rentre à la base', ['Lancer', 'Arrêter']],
            ['Sur sa base, en charge', ['Lancer']],
            ['Arrêté, hors de sa base', ['Lancer', 'Renvoyer à la base']]
        ]);
    });

    it('lance, arrête, renvoie à la base ; un double appui ne compte que pour un', async () => {
        await answer();
        for (const [label, order, status] of [
            ['Lancer', 'start', 'cleaning'], ['Arrêter', 'stop', 'idle'], ['Renvoyer à la base', 'dock', 'returning']
        ] as const) {
            await press(label);
            await press(label);
            const request = api.expectOne(`${URL}/${order}`);
            expect(request.request.method).toBe('POST');
            request.flush({ ...BASE, status, battery: 90 });
            await wait();
        }
        expect(text('.status')).toBe('Rentre à la base');
    });

    it("après un ordre, une lecture plus ancienne ne ramène pas l'ancien état", async () => {
        await answer();
        await wait(5000);
        const old = api.expectOne(URL);
        await press('Lancer');
        api.expectOne(`${URL}/start`).flush({ ...BASE, status: 'cleaning' });
        await wait();
        expect(old.cancelled).toBe(true);
        expect(text('.status')).toBe('Nettoie');
        await wait(5000);
        await answer({ status: 'cleaning', battery: 99 });
        expect(text('.level')).toBe('99 %');
    });

    it('un refus dit pourquoi', async () => {
        await answer({ battery: 8 });
        await press('Lancer');
        api.expectOne(`${URL}/start`).flush({ message: 'Batterie trop faible (8 %)' }, { status: 409, statusText: 'Conflict' });
        await wait();
        expect(text('[role=alert]')).toBe('Batterie trop faible (8 %)');
        expect(active()).toEqual(['Lancer']);
    });

    it('bloqué ou injoignable : le dit, aucun ordre possible', async () => {
        await answer({ status: 'error', problem: 'brosse coincée' });
        expect([text('.status'), text('section .error'), active()]).toEqual(['Bloqué', 'brosse coincée', []]);
        await wait(5000);
        await answer({ status: 'cleaning', battery: 64, isOnline: false });
        expect(text('.offline')).toBe('Le robot ne répond pas : voici son dernier état connu.');
        await press('Arrêter');
        expect(active()).toEqual([]);
        await wait(5000);
        await answer({ status: null, battery: null, isOnline: false });
        expect([text('.status'), text('.offline'), text('.level')]).toEqual(['État inconnu', 'Le robot ne répond pas.', null]);
    });

    it('API en panne : le dit, garde ce qui était affiché, et se remet seule', async () => {
        await answer({ status: 'cleaning', battery: 70 });
        await wait(5000);
        api.expectOne(URL).error(new ProgressEvent('error'));
        await wait();
        expect(text('[role=alert]')).toContain('ne répond pas');
        expect([text('.status'), active()]).toEqual(['Nettoie', []]);
        await wait(5000);
        await answer({ status: 'cleaning', battery: 69 });
        expect(text('[role=alert]')).toBeNull();
        expect(active().length).toBe(2);
    });
});
