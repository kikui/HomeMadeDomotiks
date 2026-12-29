import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { Absence, Regle } from '../../Models/regle.model';

const URL = 'api/v1/regles';
const ABSENCE = 'api/v1/absence';
const CAPTEURS = 'api/v1/capteurs';
const LUMOS = 'api/v1/lumos';
const SALON: Regle = {
    id: 'r1', sensor: { card: 'demo', id: 'salon' }, lamp: { card: 'demo', id: 'plafond' },
    offAfterMinutes: 5, from: null, to: null, isEnabled: true
};
const GRENIER: Regle = {
    id: 'r2', sensor: { card: 'grenier', id: 'pir' }, lamp: { card: 'demo', id: 'bande' },
    offAfterMinutes: null, from: '18:00', to: '08:00', isEnabled: false
};
const MAISON: Absence = { isActive: false, simulates: true, cleans: true, since: null, stillOn: [], robotProblem: null, doorProblem: null };
const PARTI: Absence = { ...MAISON, isActive: true, since: '2030-01-15T11:00:00Z' };
const capteur = (id: string, room: string, measures: object) => ({ card: 'demo', id, room, measures, presenceAt: null, isOnline: true });
const lampe = (id: string, name: string) =>
    ({ card: 'demo', id, name, isActive: false, color: null, brightness: null, wanted: null, isOnline: true });

// La page dans l'application, avec ses vraies routes ; l'API et l'horloge sont simulées.
describe('Page Règles', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;

    const text = (selector: string) => page.querySelector(selector)?.textContent?.trim() ?? null;
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('main button')]
        .find(b => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === label)!;
    // Une case ou un champ, par le début de son nom.
    const field = <T extends HTMLElement = HTMLInputElement>(label: string) => [...page.querySelectorAll<HTMLInputElement>('main input, main select')]
        .find(f => (f.getAttribute('aria-label') ?? f.closest('label')!.textContent!.trim()).startsWith(label)) as unknown as T;

    async function wait(ms = 0) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function press(label: string) {
        button(label).click();
        await wait();
    }

    async function set(label: string, value: string) {
        const input = field(label);
        input.value = value;
        input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input'));
        await wait();
    }

    async function answer(regles: Regle[], absence = MAISON, lumos = [lampe('plafond', 'Plafonnier'), lampe('bande', 'Bande LED')]) {
        api.expectOne(URL).flush({ regles });
        api.expectOne(ABSENCE).flush(absence);
        api.expectOne(CAPTEURS).flush({ capteurs: [
            capteur('salon', 'Salon', { presence: false }), capteur('cave', 'Cave', { temperature: 12 }), capteur('chambre', 'Chambre', { presence: null })
        ] });
        api.expectOne(LUMOS).flush({ lumos });
        await wait();
    }

    function expectCall(method: string, url: string, body: unknown = null) {
        const request = api.expectOne(r => r.method === method && r.url === url);
        expect(request.request.body).toEqual(body);
        return request;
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
        TestBed.inject(Router).navigateByUrl('/regles');
        await wait(10);
    });

    afterEach(() => {
        fixture.destroy();
        vi.useRealTimers();
        api.verify();
    });

    it('dit ce que fait chaque règle, carte débranchée comprise', async () => {
        expect(page.textContent).toContain('Chargement');
        await answer([SALON, GRENIER]);
        expect([...page.querySelectorAll('li h2')].map(h => h.textContent)).toEqual(['Salon → Plafonnier', 'pir (carte grenier) → Bande LED']);
        expect([...page.querySelectorAll('li .summary')].map(p => p.textContent)).toEqual([
            "Quelqu'un entre : la lampe s'allume. Elle s'éteint 5 min après le départ.",
            "Quelqu'un entre : la lampe s'allume, de 18:00 à 08:00. Elle ne s'éteint pas seule."
        ]);
        expect(field('Active : Salon').checked).toBe(true);
        expect(field('Active : pir').checked).toBe(false);
    });

    it('crée une règle ; seules les pièces avec un capteur de présence sont proposées', async () => {
        await answer([]);
        expect(page.textContent).toContain('Aucune règle');
        await press('Nouvelle règle');
        expect([...field<HTMLSelectElement>("Quand quelqu'un entre").options].map(o => o.text)).toEqual(['Salon', 'Chambre']);
        await set("Quand quelqu'un entre", 'demo/chambre');
        await set('Allumer', 'demo/bande');
        await set('Éteindre', '10');
        field('Seulement').click();
        await wait();
        await set('De', '');
        expect(button('Enregistrer').disabled).toBe(true);
        await set('De', '21:30');
        await press('Enregistrer');
        const body = {
            sensor: { card: 'demo', id: 'chambre' }, lamp: { card: 'demo', id: 'bande' },
            offAfterMinutes: 10, from: '21:30', to: '08:00', isEnabled: true
        };
        expectCall('POST', URL, body).flush({ id: 'r3', ...body });
        await wait();
        await answer([{ id: 'r3', ...body }]);
        expect(text('[role=status]')).toBe('« Chambre → Bande LED » est enregistrée.');
        expect(text('li h2')).toBe('Chambre → Bande LED');
    });

    it('deux lampes du même nom : la carte les distingue', async () => {
        await answer([SALON], MAISON, [lampe('plafond', 'Plafonnier'), { ...lampe('plafond', 'Plafonnier'), card: 'garage' }]);
        expect(text('li h2')).toBe('Salon → Plafonnier (carte demo)');
        await press('Nouvelle règle');
        expect([...field<HTMLSelectElement>('Allumer').options].map(o => o.text))
            .toEqual(['Plafonnier (carte demo)', 'Plafonnier (carte garage)']);
    });

    it('modifie sans rien perdre : carte débranchée, délai inhabituel, règle désactivée', async () => {
        const saved = { ...GRENIER, offAfterMinutes: 7 };
        await answer([saved]);
        await press('Modifier : pir (carte grenier) → Bande LED');
        expect(field<HTMLSelectElement>("Quand quelqu'un entre").selectedOptions[0].text).toBe('pir (carte grenier)');
        expect(field('Éteindre').value).toBe('7');
        // La page se relit pendant la saisie, sans la défaire.
        await set('Éteindre', '');
        await wait(5000);
        await answer([saved]);
        expect(field('Éteindre').value).toBe('');
        await press('Enregistrer');
        const { id, ...body } = GRENIER;
        expectCall('PUT', `${URL}/${id}`, body).flush(GRENIER);
        await wait();
        await answer([GRENIER]);
    });

    it('active et désactive depuis la liste ; un refus remet la case comme avant et dit pourquoi', async () => {
        await answer([SALON]);
        const { id, ...body } = SALON;
        field('Active').click();
        await wait();
        expectCall('PUT', `${URL}/r1`, { ...body, isEnabled: false }).flush({ ...SALON, isEnabled: false });
        await wait();
        await answer([{ ...SALON, isEnabled: false }]);
        expect(field('Active').checked).toBe(false);
        expect(text('[role=status]')).toBe('« Salon → Plafonnier » est désactivée.');

        field('Active').click();
        await wait();
        expectCall('PUT', `${URL}/r1`, body).flush({ message: "Cette règle n'existe plus" }, { status: 404, statusText: 'Not Found' });
        await wait();
        expect(text('[role=alert]')).toBe("Cette règle n'existe plus");
        expect(field('Active').checked).toBe(false);
        await answer([]);
        expect(page.querySelector('li')).toBeNull();
    });

    it('supprime après confirmation', async () => {
        await answer([SALON]);
        await press('Modifier : Salon → Plafonnier');
        await press('Supprimer');
        await press('Confirmer la suppression');
        expectCall('DELETE', `${URL}/r1`).flush(null, { status: 204, statusText: 'No Content' });
        await wait();
        await answer([]);
        expect(text('[role=status]')).toBe('Règle supprimée.');
    });

    it('mode absence : partir, voir ce qui reste allumé, revenir', async () => {
        await answer([SALON]);
        button('Je pars : tout éteindre').click();
        await press('Je pars : tout éteindre');
        const stillOn = [{ card: 'demo', id: 'plafond', name: 'Plafonnier' }];
        expectCall('PUT', ABSENCE, { isActive: true, simulates: true, cleans: true }).flush({ ...PARTI, stillOn });
        await wait();
        expect(text('section .summary')).toContain('Activé depuis le 15 janvier à');
        expect(page.querySelector('section .offline')).toBeNull();
        await wait(2000);
        await answer([SALON], { ...PARTI, stillOn });
        expect(text('section .offline')).toContain('Pas encore éteint : Plafonnier.');
        await wait(5000);
        await answer([SALON], PARTI);
        expect(page.querySelector('section .offline')).toBeNull();

        await press('Je suis de retour');
        expectCall('PUT', ABSENCE, { isActive: false, simulates: true, cleans: true }).flush(MAISON);
        await wait(2000);
        await answer([SALON]);
        expect(button('Je pars : tout éteindre')).toBeDefined();
        expect(text('[role=status]')).toContain('arrêté');
    });

    it('mode absence : dit que la porte n’est pas encore verrouillée', async () => {
        await answer([], { ...PARTI, doorProblem: 'La serrure ne répond pas' });
        expect(text('section .offline')).toBe("La porte n'est pas encore verrouillée. La serrure ne répond pas. Nouvel essai toutes les 10 secondes.");
    });

    it('mode absence : le robot part ou non au départ, et la page dit ce qui le retient', async () => {
        await answer([], { ...PARTI, robotProblem: 'Batterie trop faible (8 %)' });
        expect(text('section .offline')).toBe("Le robot n'est pas encore parti. Batterie trop faible (8 %). Nouvel essai chaque minute.");
        field('Lancer le robot').click();
        await wait();
        expectCall('PUT', ABSENCE, { isActive: true, simulates: true, cleans: false }).flush({ ...PARTI, cleans: false });
        await wait();
        expect(field('Lancer le robot').checked).toBe(false);
        expect(page.querySelector('section .offline')).toBeNull();
        await wait(2000);
        await answer([], { ...PARTI, cleans: false });
    });

    it('la simulation se coupe sans partir, et la case suit la réponse de l’API', async () => {
        await answer([]);
        field('Simuler').click();
        await wait();
        const request = expectCall('PUT', ABSENCE, { isActive: false, simulates: false, cleans: true });
        await wait(5000);
        expect(request.cancelled).toBe(true);
        expect(text('[role=alert]')).toContain('ne répond pas');
        expect(field('Simuler').checked).toBe(true);
        await answer([]);

        field('Simuler').click();
        await wait();
        expectCall('PUT', ABSENCE, { isActive: false, simulates: false, cleans: true }).flush({ ...MAISON, simulates: false });
        await wait(2000);
        await answer([], { ...MAISON, simulates: false });
        expect(field('Simuler').checked).toBe(false);
    });

    it('API en panne : le dit, garde ce qui était affiché, et se remet seule', async () => {
        await answer([SALON]);
        await wait(5000);
        api.expectOne(URL).error(new ProgressEvent('error'));
        [ABSENCE, CAPTEURS, LUMOS].forEach(url => api.expectOne(url));
        await wait();
        expect(text('[role=alert]')).toContain('ne répond pas');
        expect(text('li h2')).toBe('Salon → Plafonnier');
        await wait(5000);
        await answer([SALON]);
        expect(text('[role=alert]')).toBeNull();
    });
});
