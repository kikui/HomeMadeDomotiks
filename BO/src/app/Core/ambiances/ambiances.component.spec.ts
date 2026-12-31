import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { Ambiance } from '../../Models/ambiance.model';
import { Lumos } from '../../Models/lumos.model';
import { Prise } from '../../Models/prise.model';

const URL = 'api/v1/ambiances';
const LUMOS = 'api/v1/lumos';
const PLAFOND: Lumos = { card: 'demo', id: 'plafond', name: 'Plafonnier', room: 'Salon', isActive: false, color: null, brightness: null, wanted: null, isOnline: true };
const BANDE: Lumos = { ...PLAFOND, id: 'bande', name: 'Bande LED', isActive: true, color: '#ffb066', brightness: 60 };
const VENTILATEUR: Prise = {
    card: 'demo', id: 'ventilateur', name: 'Ventilateur', room: 'Salon', kind: 'fan', isActive: true, wanted: null, isOnline: true, running: null
};
const SECHOIR: Prise = { ...VENTILATEUR, id: 'deshumidificateur', name: 'Déshumidificateur', room: null, kind: 'dehumidifier' };
const FILM: Ambiance = {
    id: 'a1', name: 'Soirée film', lamps: [
        { card: 'demo', id: 'plafond', isActive: false },
        { card: 'demo', id: 'bande', isActive: true, color: '#5a2ca0', brightness: 20 }
    ], plugsOff: [], locksDoor: false
};
const NUIT: Ambiance = { id: 'a2', name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'bande', isActive: false }], plugsOff: [], locksDoor: true };

// La page dans l'application, avec ses vraies routes ; l'API et l'horloge sont simulées.
describe('Page Ambiances', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;

    const text = (selector: string) => page.querySelector(selector)?.textContent?.trim() ?? null;
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('main button')]
        .find(b => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === label)!;
    const field = (label: string) =>
        page.querySelector<HTMLInputElement | HTMLSelectElement>(`main [aria-label="${label}"]`);
    const name = () => page.querySelector<HTMLInputElement>('input[type=text]')!;

    async function wait(ms = 0) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function press(label: string) {
        button(label).click();
        await wait();
    }

    async function set(input: HTMLInputElement | HTMLSelectElement, value: string) {
        input.value = value;
        input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input'));
        await wait();
    }

    async function check(label: string) {
        (field(label) as HTMLInputElement).click();
        await wait();
    }

    async function answer(ambiances: Ambiance[], lumos = [PLAFOND, BANDE], prises: Prise[] = []) {
        api.expectOne(URL).flush({ ambiances });
        api.expectOne(LUMOS).flush({ lumos, prises });
        await wait();
    }

    async function openNew(lumos = [PLAFOND, BANDE], prises: Prise[] = []) {
        await press('Nouvelle ambiance');
        api.expectOne(LUMOS).flush({ lumos, prises });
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
        TestBed.inject(Router).navigateByUrl('/ambiances');
        await wait(10);
    });

    afterEach(() => {
        fixture.destroy();
        vi.restoreAllMocks();
        vi.useRealTimers();
        api.verify();
    });

    it('montre les ambiances et ce que chacune fait, lampe débranchée comprise', async () => {
        expect(page.textContent).toContain('Chargement');
        await answer([NUIT, FILM, { id: 'a3', name: 'Grenier', lamps: [{ card: 'grenier', id: 'spot', isActive: true }], plugsOff: [], locksDoor: false }]);
        expect([...page.querySelectorAll('h2')].map(h => h.textContent)).toEqual(['Bonne nuit', 'Soirée film', 'Grenier']);
        expect([...page.querySelectorAll('.summary')].map(p => p.textContent)).toEqual([
            'Éteint : Bande LED. Verrouille la porte', 'Allume : Bande LED (20 %). Éteint : Plafonnier', 'Allume : spot (carte grenier)'
        ]);
    });

    it("lance une ambiance, un double appui ne comptant que pour un", async () => {
        await answer([FILM]);
        button('Lancer : Soirée film').click();
        await press('Lancer : Soirée film');
        const request = api.expectOne(`${URL}/a1/launch`);
        expect(request.request.method).toBe('POST');
        request.flush({ ordered: 2, missed: [], isDoorLocked: null });
        await wait();
        expect(text('[role=status]')).toBe('« Soirée film » est lancée.');
        expect(text('[role=alert]')).toBeNull();
    });

    it('nomme les lampes qui n’ont pas pu suivre, et dit pourquoi rien n’est parti', async () => {
        await answer([FILM]);
        await press('Lancer : Soirée film');
        api.expectOne(`${URL}/a1/launch`).flush({ ordered: 1, missed: [{ card: 'demo', id: 'plafond', message: 'Carte hors ligne' }], isDoorLocked: null });
        await wait();
        expect(text('[role=alert]')).toBe('« Soirée film » est lancée, sauf : Plafonnier.');

        await press('Lancer : Soirée film');
        api.expectOne(`${URL}/a1/launch`).flush({ message: 'Aucune lampe joignable' }, { status: 409, statusText: 'Conflict' });
        await wait();
        expect(text('[role=alert]')).toBe('Aucune lampe joignable');

        await press('Lancer : Soirée film');
        const lost = api.expectOne(`${URL}/a1/launch`);
        await wait(5000);
        expect(lost.cancelled).toBe(true);
        expect(text('[role=alert]')).toContain('ne répond pas');
        expect(text('[role=status]')).toBe('');
    });

    it('la porte : dit si elle est verrouillée, et le signale si la serrure n’a pas répondu', async () => {
        await answer([NUIT]);
        for (const [result, status, alert] of [
            [{ ordered: 1, missed: [], isDoorLocked: true }, '« Bonne nuit » est lancée. La porte est verrouillée.', null],
            [{ ordered: 1, missed: [], isDoorLocked: false }, '',
                "« Bonne nuit » est lancée. La porte n'est pas verrouillée : la serrure ne répond pas."],
            [{ ordered: 0, missed: [{ card: 'demo', id: 'bande', message: 'x' }], isDoorLocked: true }, '',
                '« Bonne nuit » est lancée, sauf : Bande LED. La porte est verrouillée.']
        ] as const) {
            await press('Lancer : Bonne nuit');
            api.expectOne(`${URL}/a2/launch`).flush(result);
            await wait();
            expect([text('[role=status]'), text('[role=alert]')]).toEqual([status, alert]);
        }
    });

    it('verrouiller la porte se coche, sans lampe s’il le faut, et se décoche', async () => {
        await answer([]);
        await openNew([]);
        await set(name(), 'Au lit');
        expect((field('Verrouiller la porte') as HTMLInputElement).checked).toBe(false);
        expect(button('Enregistrer').disabled).toBe(true);
        await check('Verrouiller la porte');
        await press('Enregistrer');
        const created = api.expectOne(URL);
        expect(created.request.body).toEqual({ name: 'Au lit', lamps: [], plugsOff: [], locksDoor: true });
        created.flush({ id: 'a5', ...created.request.body });
        await wait();
        await answer([{ id: 'a5', ...created.request.body }, NUIT]);
        expect(text('.summary')).toBe('Verrouille la porte');

        await press('Modifier : Bonne nuit');
        expect((field('Verrouiller la porte') as HTMLInputElement).checked).toBe(true);
        await check('Verrouiller la porte');
        await press('Enregistrer');
        const changed = api.expectOne(`${URL}/a2`);
        expect(changed.request.body).toEqual({ name: 'Bonne nuit', lamps: NUIT.lamps, plugsOff: [], locksDoor: false });
        changed.flush({ ...NUIT, locksDoor: false });
        await wait();
        await answer([]);
    });

    it('éteindre une prise se coche, jamais d’office, et rien ne propose de l’allumer', async () => {
        await answer([]);
        await openNew([], [VENTILATEUR, SECHOIR]);
        await set(name(), 'Silence');
        const box = field('Éteindre : Ventilateur') as HTMLInputElement;
        expect(box.checked).toBe(false);
        expect(page.querySelector('main select')).toBeNull();
        expect(box.closest('li')!.textContent).toContain("Une ambiance ne peut pas l'allumer.");
        expect(button('Enregistrer').disabled).toBe(true);
        await check('Éteindre : Ventilateur');
        await press('Enregistrer');
        const request = api.expectOne(URL);
        expect(request.request.body).toEqual({ name: 'Silence', lamps: [], plugsOff: [{ card: 'demo', id: 'ventilateur' }], locksDoor: false });
        request.flush({ id: 'a6', ...request.request.body });
        await wait();
        await answer([{ id: 'a6', ...request.request.body }], [], [VENTILATEUR]);
        expect(text('.summary')).toBe('Éteint : Ventilateur');
    });

    it('prises enregistrées : cochées, gardées même débranchées, retirées si on les décoche ; nommées si elles n’ont pas suivi', async () => {
        const saved = { ...NUIT, plugsOff: [{ card: 'demo', id: 'ventilateur' }, { card: 'grenier', id: 'vmc' }] };
        await answer([saved], undefined, [VENTILATEUR, SECHOIR]);
        expect(text('.summary')).toBe('Éteint : Bande LED, Ventilateur, vmc (carte grenier). Verrouille la porte');
        await press('Lancer : Bonne nuit');
        api.expectOne(`${URL}/a2/launch`).flush({
            ordered: 2, missed: [{ card: 'demo', id: 'ventilateur', isPlug: true, message: 'Carte hors ligne' }], isDoorLocked: true
        });
        await wait();
        expect(text('[role=alert]')).toBe('« Bonne nuit » est lancée, sauf : Ventilateur. La porte est verrouillée.');

        await press('Modifier : Bonne nuit');
        const checked = (label: string) => (field(label) as HTMLInputElement).checked;
        expect(['Ventilateur', 'Déshumidificateur', 'vmc (carte grenier)'].map(one => checked(`Éteindre : ${one}`))).toEqual([true, false, true]);
        await check('Éteindre : Ventilateur');
        await press('Enregistrer');
        const request = api.expectOne(`${URL}/a2`);
        expect(request.request.body.plugsOff).toEqual([{ card: 'grenier', id: 'vmc' }]);
        request.flush({ id: 'a2', ...request.request.body });
        await wait();
        await answer([]);
    });

    it("crée une ambiance à partir de l'état actuel des lampes", async () => {
        await answer([]);
        expect(page.textContent).toContain('Aucune ambiance');
        await openNew([PLAFOND, { ...BANDE, wanted: { brightness: 30 } }]);
        expect(button('Enregistrer').disabled).toBe(true);
        expect([field('État : Plafonnier')!.value, field('État : Bande LED')!.value]).toEqual(['off', 'on']);
        expect(field('Couleur : Plafonnier')).toBeNull();
        expect(field('Intensité : Bande LED')!.value).toBe('30');

        await set(name(), '  Lecture ');
        await set(field('Couleur : Bande LED')!, '#ffffff');
        await set(field('Intensité : Bande LED')!, '80');
        expect(text('.level')).toBe('80 %');
        await set(field('État : Plafonnier')!, 'on');
        await press('Enregistrer');
        const request = api.expectOne(URL);
        expect(request.request.method).toBe('POST');
        expect(request.request.body).toEqual({
            name: 'Lecture', lamps: [
                { card: 'demo', id: 'plafond', isActive: true },
                { card: 'demo', id: 'bande', isActive: true, color: '#ffffff', brightness: 80 }
            ], plugsOff: [], locksDoor: false
        });
        request.flush({ id: 'a4', ...request.request.body });
        await wait();
        expect(text('[role=status]')).toBe('« Lecture » est enregistrée.');
        await answer([{ id: 'a4', ...request.request.body }]);
        expect(text('h2')).toBe('Lecture');
    });

    it('ne règle que les lampes cochées, et en demande au moins une', async () => {
        await answer([]);
        await openNew();
        await set(name(), 'Nuit');
        await check('Régler : Plafonnier');
        expect(field('État : Plafonnier')).toBeNull();
        await set(field('État : Bande LED')!, 'off');
        expect(field('Couleur : Bande LED')).toBeNull();
        await check('Régler : Bande LED');
        expect(button('Enregistrer').disabled).toBe(true);
        await check('Régler : Bande LED');
        await press('Enregistrer');
        const request = api.expectOne(URL);
        expect(request.request.body).toEqual({ name: 'Nuit', lamps: [{ card: 'demo', id: 'bande', isActive: false }], plugsOff: [], locksDoor: false });
        request.flush({ message: "Une ambiance s'appelle déjà « Nuit »" }, { status: 409, statusText: 'Conflict' });
        await wait();
        expect(text('[role=alert]')).toContain("s'appelle déjà");
        expect(name().value).toBe('Nuit');
    });

    it('modifie : réglages enregistrés, lampe débranchée gardée, lampe nouvelle non cochée', async () => {
        const saved = { ...FILM, lamps: [FILM.lamps[1], { card: 'grenier', id: 'spot', isActive: true, brightness: 5 }] };
        await answer([saved]);
        await press('Modifier : Soirée film');
        expect(name().value).toBe('Soirée film');
        expect([field('Couleur : Bande LED')!.value, field('Intensité : Bande LED')!.value]).toEqual(['#5a2ca0', '20']);
        expect((field('Régler : Plafonnier') as HTMLInputElement).checked).toBe(false);
        await set(name(), 'Cinéma');
        await press('Enregistrer');
        const request = api.expectOne(`${URL}/a1`);
        expect(request.request.method).toBe('PUT');
        expect(request.request.body).toEqual({ name: 'Cinéma', lamps: saved.lamps, plugsOff: [], locksDoor: false });
        request.flush({ ...saved, name: 'Cinéma' });
        await wait();
        await answer([{ ...saved, name: 'Cinéma' }]);
        expect(text('h2')).toBe('Cinéma');
    });

    it('supprime après confirmation ; annuler ne change rien', async () => {
        await answer([FILM]);
        await press('Modifier : Soirée film');
        await press('Supprimer');
        await press('Annuler');
        expect(text('h2')).toBe('Soirée film');

        await press('Modifier : Soirée film');
        await press('Supprimer');
        await press('Confirmer la suppression');
        const request = api.expectOne(`${URL}/a1`);
        expect(request.request.method).toBe('DELETE');
        request.flush(null, { status: 204, statusText: 'No Content' });
        await wait();
        await answer([]);
        expect(text('[role=status]')).toBe('Ambiance supprimée.');
        expect(page.querySelector('h2')).toBeNull();
    });

    it('supprimée depuis un autre appareil : le dit et relit la liste', async () => {
        await answer([FILM, NUIT]);
        await press('Lancer : Soirée film');
        api.expectOne(`${URL}/a1/launch`).flush({ message: "Cette ambiance n'existe plus" }, { status: 404, statusText: 'Not Found' });
        await wait();
        await answer([NUIT]);
        expect(text('[role=alert]')).toBe("Cette ambiance n'existe plus");
        expect(page.querySelectorAll('h2').length).toBe(1);
    });

    it('API en panne : réessayer relit, et la page se relit aussi au retour dessus', async () => {
        api.expectOne(LUMOS);
        api.expectOne(URL).error(new ProgressEvent('error'));
        await wait();
        expect(text('[role=alert]')).toContain('ne répond pas');
        await press('Réessayer');
        await answer([FILM]);
        expect(text('[role=alert]')).toBeNull();

        document.dispatchEvent(new Event('visibilitychange'));
        await wait();
        await answer([FILM, NUIT]);
        expect(page.querySelectorAll('h2').length).toBe(2);
    });
});
