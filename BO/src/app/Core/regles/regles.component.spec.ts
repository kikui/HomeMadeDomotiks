import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { Horaire } from '../../Models/horaire.model';
import { Prise, PriseKind, RegleAir } from '../../Models/prise.model';
import { Prevu, PrevuEvent } from '../../Models/prevu.model';
import { Absence, Regle, ReglesRoom } from '../../Models/regle.model';
import { Reveil } from '../../Models/reveil.model';
import { Soleil } from '../../Models/soleil.model';

const URL = 'api/v1/regles';
const HORAIRES = 'api/v1/horaires';
const REVEILS = 'api/v1/reveils';
const AMBIANCES = 'api/v1/ambiances';
const ABSENCE = 'api/v1/absence';
const CAPTEURS = 'api/v1/capteurs';
const LUMOS = 'api/v1/lumos';
const SOLEIL = 'api/v1/soleil';
const PREVU = 'api/v1/prevu';
const RIEN: Prevu = { today: '2030-01-15', isAway: false, events: [] };
const HIVER: Soleil = { sunrise: '08:38', sunset: '17:21' };
const SALON: Regle = {
    id: 'r1', sensor: { card: 'demo', id: 'salon' }, lamp: { card: 'demo', id: 'plafond' }, room: null, brightness: null, color: null,
    offAfterMinutes: 5, from: null, to: null, isEnabled: true
};
const GRENIER: Regle = {
    id: 'r2', sensor: { card: 'grenier', id: 'pir' }, lamp: { card: 'demo', id: 'bande' }, room: null, brightness: null, color: null,
    offAfterMinutes: null, from: '18:00', to: '08:00', isEnabled: false
};
const NUIT: Horaire = { id: 'h1', action: 'ambiance', ambiance: 'a1', time: '23:00', days: [1, 2, 3, 4, 5, 6, 7], isEnabled: true, skipped: [], last: null };
const MATIN: Reveil = {
    id: 'v1', lamp: { card: 'demo', id: 'bande' }, brightness: 80, minutes: 30, time: '07:00', days: [1, 2, 3, 4, 5],
    date: null, skipped: [], isEnabled: true, isRising: false, last: null
};
const ambiance = (id: string, name: string) => ({ id, name, lamps: [], plugsOff: [], locksDoor: true });
const MAISON: Absence = { isActive: false, simulates: true, cleans: true, since: null, backAt: null, stillOn: [], robotProblem: null, doorProblem: null };
const PARTI: Absence = { ...MAISON, isActive: true, since: '2030-01-15T11:00:00Z' };
const capteur = (id: string, room: string, measures: object) => ({ card: 'demo', id, room, measures, presenceAt: null, isOnline: true });
const lampe = (id: string, name: string) =>
    ({ card: 'demo', id, name, room: null as string | null, isActive: false, color: null as string | null, brightness: null as number | null, wanted: null, isOnline: true });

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

    async function answer(regles: Regle[], absence = MAISON, lumos = [lampe('plafond', 'Plafonnier'), lampe('bande', 'Bande LED')],
        horaires: Horaire[] = [], ambiances = [ambiance('a1', 'Bonne nuit'), ambiance('a2', 'Soirée film')], soleil = HIVER, reveils: Reveil[] = [], rooms: ReglesRoom[] = [], prevu = RIEN, prises: Partial<Prise>[] = []) {
        api.expectOne(URL).flush({ regles, rooms });
        api.expectOne(HORAIRES).flush({ horaires });
        api.expectOne(REVEILS).flush({ reveils });
        api.expectOne(AMBIANCES).flush({ ambiances });
        api.expectOne(ABSENCE).flush(absence);
        api.expectOne(CAPTEURS).flush({ capteurs: [
            capteur('salon', 'Salon', { presence: false }), capteur('cave', 'Cave', { temperature: 12 }), capteur('chambre', 'Chambre', { presence: null })
        ] });
        api.expectOne(LUMOS).flush({ lumos, prises });
        api.expectOne(SOLEIL).flush(soleil);
        api.expectOne(PREVU).flush(prevu);
        await wait();
    }

    const answerHoraires = (horaires: Horaire[], ambiances?: ReturnType<typeof ambiance>[]) => answer([], MAISON, [], horaires, ambiances);

    const answerReveils = (reveils: Reveil[], lumos = [lampe('plafond', 'Plafonnier'), { ...lampe('bande', 'Bande LED'), brightness: 60 }]) =>
        answer([], MAISON, lumos, [], undefined, undefined, reveils);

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
            sensor: { card: 'demo', id: 'chambre' }, lamp: { card: 'demo', id: 'bande' }, room: null, brightness: null, color: null,
            offAfterMinutes: 10, from: '21:30', to: '08:00', isEnabled: true
        };
        expectCall('POST', URL, body).flush({ id: 'r3', ...body });
        await wait();
        await answer([{ id: 'r3', ...body }]);
        expect(text('[role=status]')).toBe('« Chambre → Bande LED » est enregistrée.');
        expect(text('li h2')).toBe('Chambre → Bande LED');
    });

    it('lampes du même nom : la pièce les distingue, à défaut la carte', async () => {
        await answer([SALON], MAISON, [
            lampe('plafond', 'Plafonnier'), { ...lampe('plafond', 'Plafonnier'), card: 'garage' },
            { ...lampe('mur', 'Plafonnier'), room: 'Cuisine' }
        ]);
        expect(text('li h2')).toBe('Salon → Plafonnier (carte demo)');
        await press('Nouvelle règle');
        expect([...field<HTMLSelectElement>('Allumer').options].map(o => o.text))
            .toEqual(['Toute la pièce : Cuisine', 'Plafonnier (carte demo)', 'Plafonnier (carte garage)', 'Plafonnier (Cuisine)']);
    });

    it('allume toute une pièce, la même ou une autre, et dit ce qui restera allumé', async () => {
        const lampes = [
            { ...lampe('plafond', 'Plafonnier'), room: 'Salon' }, { ...lampe('bande', 'Bande LED'), room: 'salon' },
            { ...lampe('chevet', 'Chevet'), room: 'Chambre' }, lampe('cave', 'Néon')
        ];
        const piece = { ...SALON, lamp: null, room: 'salon' };
        const autre = { ...piece, id: 'r4', room: 'Grenier', offAfterMinutes: null, isEnabled: false };
        await answer([piece, autre], MAISON, lampes);
        expect([...page.querySelectorAll('li h2')].map(h => h.textContent)).toEqual(['Salon → toute la pièce', 'Salon → toute la pièce (Grenier)']);
        expect([...page.querySelectorAll('li .summary')].map(p => p.textContent)).toEqual([
            "Quelqu'un entre : toutes les lampes s'allument. Elles s'éteignent 5 min après le départ, sauf celles déjà allumées avant.",
            "Quelqu'un entre : toutes les lampes s'allument. Elles ne s'éteignent pas seules."
        ]);

        // Une pièce qu'aucune carte n'annonce en ce moment reste choisie.
        await press('Modifier : Salon → toute la pièce (Grenier)');
        const choix = () => field<HTMLSelectElement>('Allumer');
        expect(choix().selectedOptions[0].text).toBe('Toute la pièce : Grenier');
        await press('Annuler');

        await press('Modifier : Salon → toute la pièce');
        expect([...choix().options].map(o => o.text))
            .toEqual(['Toute la pièce : Chambre', 'Toute la pièce : Salon', 'Plafonnier', 'Bande LED', 'Chevet', 'Néon']);
        expect(choix().selectedOptions[0].text).toBe('Toute la pièce : Salon');
        await set('Allumer', 'demo/chevet');
        await set('Allumer', 'room:Chambre');
        await press('Enregistrer');
        const { id, ...body } = { ...piece, room: 'Chambre' };
        expectCall('PUT', `${URL}/${id}`, body).flush({ id, ...body });
        await wait();
        await answer([{ id, ...body }], MAISON, lampes);
        expect(text('[role=status]')).toBe('« Salon → toute la pièce (Chambre) » est enregistrée.');
    });

    const bande = { ...lampe('bande', 'Bande LED'), room: 'Salon', color: '#ffb066', brightness: 60 };
    const checks = () => [...page.querySelectorAll('form .check')].map(l => l.textContent!.trim());

    it('lumière douce : intensité et couleur, seulement pour une lampe qui les a', async () => {
        const lampes = [lampe('plafond', 'Plafonnier'), bande];
        await answer([], MAISON, lampes);
        await press('Nouvelle règle');
        expect(checks()).toEqual(['Seulement à certaines heures']);
        await set('Allumer', 'demo/bande');
        expect(checks()).toEqual(["Choisir l'intensité", 'Choisir la couleur', 'Seulement à certaines heures']);
        expect(field('Intensité')).toBeUndefined();
        for (const box of ["Choisir l'intensité", 'Choisir la couleur']) {
            field(box).click();
            await wait();
        }
        expect([field('Intensité').value, field('Couleur').value]).toEqual(['10', '#ff8a3d']);
        expect(page.textContent).not.toContain('réglable');
        await set('Intensité', '25');
        await set('Couleur', '#ff0000');
        expect(text('.level')).toBe('25 %');
        await press('Enregistrer');
        const body = {
            sensor: { card: 'demo', id: 'salon' }, lamp: { card: 'demo', id: 'bande' }, room: null,
            brightness: 25, color: '#ff0000', offAfterMinutes: 5, from: null, to: null, isEnabled: true
        };
        expectCall('POST', URL, body).flush({ id: 'r5', ...body });
        await wait();
        await answer([{ id: 'r5', ...body }, { ...SALON, color: '#00ff00' }, { ...SALON, brightness: 5 }], MAISON, lampes);
        expect([...page.querySelectorAll('li .summary')].map(p => p.textContent!.split('.')[0])).toEqual([
            "Quelqu'un entre : la lampe s'allume à 25 %, dans la couleur choisie",
            "Quelqu'un entre : la lampe s'allume dans la couleur choisie",
            "Quelqu'un entre : la lampe s'allume à 5 %"
        ]);
        expect(page.querySelectorAll('li .swatch').length).toBe(2);

        await press('Modifier : Salon → Bande LED');
        field('Choisir la couleur').click();
        await wait();
        await press('Enregistrer');
        expectCall('PUT', `${URL}/r5`, { ...body, color: null }).flush({ id: 'r5', ...body, color: null });
        await wait();
        await answer([]);
    });

    it('lumière douce dans une pièce : nomme les lampes qui ne se règlent pas, et ne perd rien si la bande est débranchée', async () => {
        const plafond = { ...lampe('plafond', 'Plafonnier'), room: 'Salon' };
        const regle = { ...SALON, lamp: null, room: 'Salon', brightness: 10 };
        await answer([regle], MAISON, [plafond, bande]);
        await press('Modifier : Salon → toute la pièce');
        expect(page.textContent).toContain('Sans intensité réglable : Plafonnier.');
        await wait(5000);
        await answer([regle], MAISON, [plafond]);
        expect(checks()).toEqual(["Choisir l'intensité", 'Seulement à certaines heures']);
        await press('Enregistrer');
        const { id, ...body } = regle;
        expectCall('PUT', `${URL}/${id}`, body).flush(regle);
        await wait();
        await answer([regle], MAISON, [plafond]);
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

    it('met une pièce en pause pour un temps choisi, le dit sur ses règles, et reprend avant la fin', async () => {
        const answerRooms = (...rooms: ReglesRoom[]) => answer([SALON, GRENIER], MAISON, undefined, [], undefined, undefined, [], rooms);
        const salon: ReglesRoom = { room: 'Salon', minutesLeft: null, regles: ['r1'] };
        const cave: ReglesRoom = { room: 'Cave', minutesLeft: null, regles: ['r1'] };
        const list = () => field<HTMLSelectElement>('Pause : Salon');
        const paused = () => [...page.querySelectorAll('li')].map(li => li.querySelector('.offline')?.textContent ?? null);
        await answerRooms(cave, salon);
        expect(list().selectedOptions[0].text).toBe('Mettre en pause…');
        expect(button('Reprendre : Salon')).toBeUndefined();
        expect(paused()).toEqual([null, null]);

        await set('Pause : Salon', '180');
        expectCall('PUT', `${URL}/pause`, { room: 'Salon', minutes: 180 }).flush({ rooms: [cave, { ...salon, minutesLeft: 180 }] });
        await wait();
        await answerRooms(cave, { ...salon, minutesLeft: 95 });
        expect(text('[role=status]')).toBe('Règles en pause pendant 3 h : Salon.');
        expect(list().value).toBe('');
        expect(list().selectedOptions[0].text).toBe('En pause encore 1 h 35');
        expect(paused()).toEqual(['En pause encore 1 h 35.', null]);

        await press('Reprendre : Salon');
        expectCall('PUT', `${URL}/pause`, { room: 'Salon', minutes: null }).flush({ rooms: [cave, salon] });
        await wait();
        await answerRooms(cave, salon);
        expect(text('[role=status]')).toBe('Les règles reprennent : Salon.');
        expect(paused()).toEqual([null, null]);
    });

    it('pause refusée : la page dit pourquoi et se relit ; sans règle active, rien à mettre en pause', async () => {
        await answer([SALON], MAISON, undefined, [], undefined, undefined, [], [{ room: 'Salon', minutesLeft: null, regles: ['r1'] }]);
        await set('Pause : Salon', '30');
        expectCall('PUT', `${URL}/pause`, { room: 'Salon', minutes: 30 })
            .flush({ message: 'Aucune règle active dans cette pièce' }, { status: 404, statusText: 'Not Found' });
        await wait();
        expect(text('[role=alert]')).toBe('Aucune règle active dans cette pièce');
        await answer([]);
        expect(page.querySelector('#pause')).toBeNull();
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

    it('dit ce que fait chaque horaire, et ce qui n’a pas suivi la dernière fois', async () => {
        await answerHoraires([
            NUIT,
            { ...NUIT, id: 'h2', ambiance: 'a2', time: '20:30', days: [6, 7], isEnabled: false },
            { ...NUIT, id: 'h3', time: '22:00', days: [1, 3, 5], last: { at: '2030-01-14T21:00:00Z', problem: 'Pas réglé : Plafonnier' } },
            { ...NUIT, id: 'h4', ambiance: 'disparue', days: [2] }
        ]);
        expect([...page.querySelectorAll('li h3')].map(h => h.textContent))
            .toEqual(['Bonne nuit à 23:00', 'Soirée film à 20:30', 'Bonne nuit à 22:00', 'Ambiance supprimée à 23:00']);
        const summaries = [...page.querySelectorAll('li .summary')].map(p => p.textContent);
        expect(summaries.filter((_, i) => i !== 2)).toEqual(['Tous les jours.', 'Le samedi et le dimanche.', 'Le mardi.']);
        expect(summaries[2]).toMatch(/^Le lundi, mercredi et vendredi\. Dernier lancement : 14 janvier à \d\d:00\.$/);
        expect([...page.querySelectorAll('li .offline')].map(p => p.textContent)).toEqual(['Pas réglé : Plafonnier.']);
        expect(field('Actif : Bonne nuit à 23:00').checked).toBe(true);
        expect(field('Actif : Soirée film').checked).toBe(false);
    });

    it('crée un horaire : une ambiance, une heure, au moins un jour', async () => {
        await answerHoraires([]);
        expect(page.textContent).toContain('Aucun horaire');
        await press('Nouvel horaire');
        expect(text('h1')).toBe('Nouvel horaire');
        expect([...field<HTMLSelectElement>('Lancer').options].map(o => o.text)).toEqual(['Bonne nuit', 'Soirée film', 'Le robot aspirateur']);
        expect(field('À').value).toBe('23:00');
        const days = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
        for (const day of days) {
            expect(field(day).checked).toBe(true);
            field(day).click();
            await wait();
        }
        expect(button('Enregistrer').disabled).toBe(true);
        for (const day of ['samedi', 'lundi']) field(day).click();
        await set('À', '');
        expect(button('Enregistrer').disabled).toBe(true);
        await set('À', '21:15');
        await set('Lancer', 'a2');
        // La page se relit pendant la saisie, sans la défaire.
        await wait(5000);
        await answerHoraires([]);
        await press('Enregistrer');
        const body = { action: 'ambiance' as const, ambiance: 'a2', time: '21:15', days: [1, 6], isEnabled: true };
        const saved = { id: 'h2', ...body, skipped: [], last: null };
        expectCall('POST', HORAIRES, body).flush(saved);
        await wait();
        await answerHoraires([saved]);
        expect(text('[role=status]')).toBe('« Soirée film à 21:15 » est enregistré.');
        expect(text('li h3')).toBe('Soirée film à 21:15');
    });

    it('modifie un horaire sans le réactiver ; un refus reste dans le formulaire', async () => {
        const off = { ...NUIT, isEnabled: false };
        await answerHoraires([off]);
        await press('Modifier : Bonne nuit à 23:00');
        await set('À', '22:45');
        await press('Enregistrer');
        const body = { action: 'ambiance' as const, ambiance: 'a1', time: '22:45', days: NUIT.days, isEnabled: false };
        expectCall('PUT', `${HORAIRES}/h1`, body).flush({ message: "Cette ambiance n'existe plus" }, { status: 400, statusText: 'Bad Request' });
        await wait();
        expect(text('[role=alert]')).toBe("Cette ambiance n'existe plus");
        expect(field('À').value).toBe('22:45');
        await press('Annuler');
        expect(text('[role=alert]')).toBeNull();
        expect(text('li h3')).toBe('Bonne nuit à 23:00');
    });

    it('un horaire suit le soleil : avant ou après le coucher, et la page dit à quelle heure ce sera', async () => {
        await answerHoraires([]);
        await press('Nouvel horaire');
        await set('Heure ou soleil', 'sunset');
        expect(text('.moment .hint')).toBe("Aujourd'hui à 17:21.");
        expect(field<HTMLSelectElement>('Avant ou après').selectedOptions[0].text).toBe("À l'instant même");
        await set('Avant ou après', '15');
        expect(text('.moment .hint')).toBe("Aujourd'hui à 17:36.");
        await press('Enregistrer');
        const body = { action: 'ambiance' as const, ambiance: 'a1', time: 'sunset+15', days: NUIT.days, isEnabled: true };
        const saved = { id: 'h2', ...body, skipped: [], last: null };
        expectCall('POST', HORAIRES, body).flush(saved);
        await wait();
        await answerHoraires([saved]);
        expect(text('[role=status]')).toBe('« Bonne nuit 15 min après le coucher du soleil » est enregistré.');
        expect(text('li h3')).toBe('Bonne nuit 15 min après le coucher du soleil');
        expect(text('li .summary')).toBe("Tous les jours. Aujourd'hui, ce serait à 17:36.");

        // Un décalage venu d'ailleurs reste au choix ; revenir à une heure fixe en propose une.
        await wait(5000);
        await answerHoraires([{ ...saved, time: 'sunrise-100' }]);
        expect(text('li h3')).toBe('Bonne nuit 1 h 40 avant le lever du soleil');
        await press('Modifier : Bonne nuit 1 h 40 avant le lever du soleil');
        expect(field('Avant ou après').value).toBe('-100');
        await set('Heure ou soleil', '');
        expect(field('À').value).toBe('23:00');
    });

    it('une règle suit le soleil, du coucher au lever', async () => {
        await answer([SALON]);
        await press('Modifier : Salon → Plafonnier');
        field('Seulement').click();
        await wait();
        await set('Heure ou soleil : De', 'sunset');
        await set('Heure ou soleil : À', 'sunset');
        expect(button('Enregistrer').disabled).toBe(true);
        await set('Heure ou soleil : À', 'sunrise');
        await set('Avant ou après : À', '-30');
        await press('Enregistrer');
        const { id, ...rest } = SALON;
        const body = { ...rest, from: 'sunset', to: 'sunrise-30' };
        expectCall('PUT', `${URL}/r1`, body).flush({ id, ...body });
        await wait();
        await answer([{ id, ...body }]);
        expect(text('li .summary')).toContain(
            "la lampe s'allume, du coucher du soleil à 30 min avant le lever du soleil (aujourd'hui, de 17:21 à 08:08).");
    });

    it('sans position réglée : le soleil ne se choisit pas, et ce qui le suivait est dit suspendu', async () => {
        const sans: Soleil = { sunrise: null, sunset: null };
        await answer([{ ...SALON, from: 'sunset', to: '23:00' }, GRENIER], MAISON, [], [{ ...NUIT, time: 'sunset' }, NUIT], undefined, sans);
        expect([...page.querySelectorAll('li')].map(li => li.querySelector('.offline')?.textContent?.split(' :')[0] ?? null))
            .toEqual(['Suspendue', null, 'Suspendu', null]);
        expect(text('li h3')).toBe('Bonne nuit au coucher du soleil');
        await press('Nouvel horaire');
        expect([...field<HTMLSelectElement>('Heure ou soleil').options].map(o => o.disabled)).toEqual([false, true, true]);
        expect(text('.moment .hint')).toContain('réglez la position');
    });

    it('active, désactive et supprime un horaire', async () => {
        await answerHoraires([NUIT]);
        field('Actif').click();
        await wait();
        const { id, last, skipped, ...body } = NUIT;
        const off = { ...NUIT, isEnabled: false };
        expectCall('PUT', `${HORAIRES}/h1`, { ...body, isEnabled: false }).flush(off);
        await wait();
        await answerHoraires([off]);
        expect(field('Actif').checked).toBe(false);
        expect(text('[role=status]')).toBe('« Bonne nuit à 23:00 » est désactivé.');

        await press('Modifier : Bonne nuit à 23:00');
        await press('Supprimer');
        await press('Confirmer la suppression');
        expectCall('DELETE', `${HORAIRES}/h1`).flush(null, { status: 204, statusText: 'No Content' });
        await wait();
        await answerHoraires([]);
        expect(text('[role=status]')).toBe('Horaire supprimé.');
        expect(page.querySelector('li h3')).toBeNull();
    });

    it('un horaire lance le robot aspirateur, et la page dit quand il n’a pas pu partir', async () => {
        await answerHoraires([]);
        await press('Nouvel horaire');
        await set('Lancer', 'robot');
        expect(text('form > .hint')).toMatch(/^Il nettoie une fois, puis rentre à sa base\.\s+Rien ne se lance pendant le mode absence\.$/);
        await set('À', '10:00');
        field('dimanche').click();
        await wait();
        await press('Enregistrer');
        const body = { action: 'robot' as const, ambiance: null, time: '10:00', days: [1, 2, 3, 4, 5, 6], isEnabled: true };
        const saved = { id: 'h2', ...body, skipped: [], last: null };
        expectCall('POST', HORAIRES, body).flush(saved);
        await wait();
        await answerHoraires([saved]);
        expect(text('[role=status]')).toBe('« Robot aspirateur à 10:00 » est enregistré.');
        expect(text('li h3')).toBe('Robot aspirateur à 10:00');

        await wait(5000);
        await answerHoraires([{ ...saved, last: { at: '2030-01-14T09:00:00Z', problem: 'Batterie trop faible (8 %)' } }]);
        expect(text('li .summary')).toContain('Dernier essai : 14 janvier');
        expect(text('li .offline')).toBe("Le robot n'est pas parti. Batterie trop faible (8 %).");
        field('Actif').click();
        await wait();
        expectCall('PUT', `${HORAIRES}/h2`, { ...body, isEnabled: false }).flush({ ...saved, isEnabled: false });
        await wait();
        await answerHoraires([{ ...saved, isEnabled: false }]);
    });

    it('un horaire passe du robot à une ambiance', async () => {
        const robot: Horaire = { ...NUIT, action: 'robot', ambiance: null };
        await answerHoraires([robot]);
        await press('Modifier : Robot aspirateur à 23:00');
        expect(field('Lancer').value).toBe('robot');
        await set('Lancer', 'a2');
        await press('Enregistrer');
        const body = { action: 'ambiance', ambiance: 'a2', time: '23:00', days: NUIT.days, isEnabled: true };
        expectCall('PUT', `${HORAIRES}/h1`, body).flush({ ...NUIT, ambiance: 'a2' });
        await wait();
        await answerHoraires([{ ...NUIT, ambiance: 'a2' }]);
        expect(text('[role=status]')).toBe('« Soirée film à 23:00 » est enregistré.');
    });

    it('sans ambiance, seul le robot se choisit, et la page dit où créer une ambiance', async () => {
        await answerHoraires([], []);
        await press('Nouvel horaire');
        expect([...field<HTMLSelectElement>('Lancer').options].map(o => o.text)).toEqual(['Le robot aspirateur']);
        expect(page.querySelector('form')!.textContent).toContain("créez-la d'abord dans la page Ambiances");
        await press('Enregistrer');
        const body = { action: 'robot' as const, ambiance: null, time: '23:00', days: NUIT.days, isEnabled: true };
        expectCall('POST', HORAIRES, body).flush({ id: 'h2', ...body, skipped: [], last: null });
        await wait();
        await answerHoraires([{ id: 'h2', ...body, skipped: [], last: null }], []);
    });

    it('dit ce que fait chaque réveil, et comment a fini le dernier', async () => {
        const at = '2030-01-14T06:00:00Z';
        await answerReveils([
            MATIN,
            { ...MATIN, id: 'v2', time: '00:10', days: [6, 7], isEnabled: false, last: { at, note: 'Lampe déjà allumée', problem: null } },
            { ...MATIN, id: 'v3', isRising: true, last: { at, note: null, problem: null } },
            { ...MATIN, id: 'v4', lamp: { card: 'grenier', id: 'spot' }, last: { at, note: null, problem: 'Carte hors ligne' } }
        ]);
        expect([...page.querySelectorAll('li h3')].map(h => h.textContent))
            .toEqual(['Bande LED à 07:00', 'Bande LED à 00:10', 'Bande LED à 07:00', 'spot (carte grenier) à 07:00']);
        const summaries = [...page.querySelectorAll('li .summary')].map(p => p.textContent);
        const matin = "Du lundi au vendredi, de 06:30 à 07:00, jusqu'à 80 %.";
        expect(summaries.filter((_, i) => i !== 1)).toEqual([matin, `${matin} La lumière monte en ce moment.`, matin]);
        expect(summaries[1]).toMatch(/^Le samedi et le dimanche, de 23:40 à 00:10, jusqu'à 80 %\. Dernier réveil : 14 janvier à \d\d:00\. Lampe déjà allumée\.$/);
        expect([...page.querySelectorAll('li .offline')].map(p => p.textContent)).toEqual(['Dernier réveil raté. Carte hors ligne.']);
        expect(field('Actif : Bande LED à 00:10').checked).toBe(false);
    });

    it('crée un réveil : seules les lampes à intensité réglable, une heure, au moins un jour', async () => {
        await answerReveils([]);
        expect(page.textContent).toContain('Aucun réveil');
        await press('Nouveau réveil');
        expect([...field<HTMLSelectElement>('Lampe').options].map(o => o.text)).toEqual(['Bande LED']);
        expect(text('.hint')).toContain('La lampe commence à 06:30.');
        await set('Heure du réveil', '');
        expect(button('Enregistrer').disabled).toBe(true);
        await set('Heure du réveil', '06:15');
        await set('Monter pendant', '20');
        expect(text('.hint')).toContain('La lampe commence à 05:55.');
        await set('Intensité au réveil', '65');
        expect(text('.level')).toBe('65 %');
        for (const day of ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi']) {
            field(day).click();
            await wait();
        }
        expect(button('Enregistrer').disabled).toBe(true);
        field('samedi').click();
        // La page se relit pendant la saisie, sans la défaire.
        await wait(5000);
        await answerReveils([]);
        await press('Enregistrer');
        const body = { lamp: { card: 'demo', id: 'bande' }, brightness: 65, minutes: 20, time: '06:15', days: [6], isEnabled: true };
        const saved = { ...body, id: 'v2', date: null, skipped: [], isRising: false, last: null };
        expectCall('POST', REVEILS, body).flush(saved);
        await wait();
        await answerReveils([saved]);
        expect(text('[role=status]')).toBe('« Bande LED à 06:15 » est enregistré.');
        expect(text('li h3')).toBe('Bande LED à 06:15');
    });

    it('sans lampe à intensité réglable, un réveil ne s’enregistre pas, et la page dit pourquoi', async () => {
        await answerReveils([], [lampe('plafond', 'Plafonnier')]);
        await press('Nouveau réveil');
        expect(text('.offline')).toContain('Il faut une lampe à intensité réglable');
        expect(button('Enregistrer').disabled).toBe(true);
    });

    it('modifie un réveil sans rien perdre, lampe débranchée comprise ; un refus reste dans le formulaire', async () => {
        const { isRising, last, id, date, skipped, ...reglages } = { ...MATIN, lamp: { card: 'grenier', id: 'spot' }, minutes: 25, isEnabled: false };
        await answerReveils([{ isRising, last, id, date, skipped, ...reglages }]);
        await press('Modifier : spot (carte grenier) à 07:00');
        await set('Heure du réveil', '07:30');
        await press('Enregistrer');
        expectCall('PUT', `${REVEILS}/v1`, { ...reglages, time: '07:30' })
            .flush({ message: "Ce réveil n'existe plus" }, { status: 404, statusText: 'Not Found' });
        await wait();
        await answerReveils([]);
        expect(text('[role=alert]')).toBe("Ce réveil n'existe plus");
        expect(text('h1')).toBe('Modifier le réveil');
        await press('Annuler');
        expect(text('h1')).toBe('Règles');
    });

    it('désactive et supprime un réveil', async () => {
        await answerReveils([MATIN]);
        const { id, isRising, last, date, skipped, ...reglages } = MATIN;
        field('Actif : Bande LED').click();
        await wait();
        expectCall('PUT', `${REVEILS}/v1`, { ...reglages, isEnabled: false }).flush({ ...MATIN, isEnabled: false });
        await wait();
        await answerReveils([{ ...MATIN, isEnabled: false }]);
        expect(text('[role=status]')).toBe('« Bande LED à 07:00 » est désactivé.');
        await press('Modifier : Bande LED à 07:00');
        await press('Supprimer');
        await press('Confirmer la suppression');
        expectCall('DELETE', `${REVEILS}/v1`).flush(null);
        await wait();
        await answerReveils([]);
        expect(text('[role=status]')).toBe('Réveil supprimé.');
    });

    it('un réveil demandé à la voix pour une seule fois : dit son jour, et ne peut qu’être supprimé', async () => {
        const unique = { ...MATIN, id: 'v2', time: '08:00', days: [4], date: '2030-01-17' };
        await answerReveils([unique]);
        expect(text('li .summary')).toBe("Une seule fois, jeudi 17 janvier, de 07:30 à 08:00, jusqu'à 80 %.");
        expect(page.querySelector('li input')).toBeNull();
        await press('Supprimer : Bande LED à 08:00');
        expectCall('DELETE', `${REVEILS}/v2`).flush(null);
        await wait();
        await answerReveils([]);
        expect(text('[role=status]')).toBe('« Bande LED à 08:00 » est supprimé.');
    });

    it('des jours sautés à la voix : les dit, et les rétablit', async () => {
        const saute = { ...MATIN, skipped: ['2030-01-17', '2030-02-01'] };
        await answerReveils([saute]);
        expect([...page.querySelectorAll('li .summary')].map(p => p.textContent)).toContain('Pas de réveil jeudi 17 janvier et vendredi 1 février.');
        const { id, isRising, last, date, skipped, ...reglages } = MATIN;
        await press('Rétablir : Bande LED à 07:00');
        expectCall('PUT', `${REVEILS}/v1`, { ...reglages, skipped: [] }).flush(MATIN);
        await wait();
        await answerReveils([MATIN]);
        expect(text('[role=status]')).toBe('« Bande LED à 07:00 » ne saute plus aucun jour.');
        expect(page.textContent).not.toContain('Pas de réveil');
    });

    const answerPrevu = (events: PrevuEvent[], isAway = false) =>
        answer([], MAISON, undefined, [], undefined, undefined, [], [], { ...RIEN, isAway, events }, [{ card: 'demo', id: 'ventilateur', name: 'Ventilateur' }]);
    const prevuDays = () => [...page.querySelectorAll('app-prevu h3')].map(h => h.textContent);
    const prevuLines = () => [...page.querySelectorAll('app-prevu li')]
        .map(li => [li.querySelector('time'), ...li.querySelectorAll('p')].map(part => part!.textContent!.trim()));

    it('montre ce que la maison fera seule d’ici demain soir, dans l’ordre, avec les noms', async () => {
        const [plafond, bande, ventilateur] = ['plafond', 'bande', 'ventilateur'].map(id => ({ card: 'demo', id }));
        const [today, tomorrow] = [{ day: '2030-01-15', state: 'planned' as const }, { day: '2030-01-16', state: 'planned' as const }];
        await answerPrevu([
            { ...today, kind: 'minuterie', time: '13:30', lamp: plafond, room: null, plug: null },
            { ...today, kind: 'minuterie', time: '13:45', lamp: null, room: 'Salon', plug: null },
            { ...today, kind: 'minuterie', time: '14:00', lamp: null, room: null, plug: ventilateur },
            { ...today, kind: 'pause', time: '15:00', room: 'Salon' },
            { ...today, kind: 'horaire', id: 'h1', on: '2030-01-15', time: '17:36', action: 'ambiance', ambiance: 'a2', moment: 'sunset+15' },
            { ...today, kind: 'horaire', id: 'h1', on: '2030-01-15', time: '23:00', action: 'ambiance', ambiance: 'a1', moment: '23:00' },
            { ...tomorrow, kind: 'reveil', id: 'v1', on: '2030-01-16', time: '06:30', lamp: bande, brightness: 80, until: '07:00' },
            { ...tomorrow, kind: 'horaire', id: 'h1', on: '2030-01-15', time: '10:00', action: 'robot', ambiance: null, moment: '10:00' }
        ]);
        expect(prevuDays()).toEqual(["Aujourd'hui", 'Demain, mercredi 16 janvier']);
        expect(prevuLines()).toEqual([
            ['13:30', 'Éteindre : Plafonnier', 'Minuterie'],
            ['13:45', 'Éteindre toute la pièce : Salon', 'Minuterie'],
            ['14:00', 'Éteindre : Ventilateur', 'Minuterie'],
            ['15:00', 'Fin de la pause des règles : Salon'],
            ['17:36', 'Ambiance «\u00a0Soirée film\u00a0»', '15 min après le coucher du soleil'],
            ['23:00', 'Ambiance «\u00a0Bonne nuit\u00a0»'],
            ['06:30', 'Réveil en lumière : Bande LED', "La lumière commence à monter, jusqu'à 80 % à 07:00."],
            ['10:00', 'Robot aspirateur']
        ]);
    });

    it('dit ce qui est en retard, en cours ou sauté', async () => {
        const reveil = { kind: 'reveil' as const, id: 'v1', on: '2030-01-16', lamp: { card: 'grenier', id: 'spot' }, brightness: 80, until: '00:10' };
        await answerPrevu([
            { kind: 'horaire', id: 'h1', on: '2030-01-14', day: '2030-01-14', time: '23:55', state: 'late', action: 'robot', ambiance: null, moment: '23:55' },
            { kind: 'minuterie', day: '2030-01-14', time: '23:58', state: 'late', lamp: { card: 'demo', id: 'plafond' }, room: null, plug: null },
            { ...reveil, day: '2030-01-15', time: '00:05', until: '00:05', state: 'late' },
            { ...reveil, day: '2030-01-15', time: '00:10', state: 'rising' },
            { ...reveil, day: '2030-01-15', time: '23:40', state: 'skipped' }
        ]);
        expect(prevuDays()).toEqual(['Hier', "Aujourd'hui"]);
        expect(prevuLines()).toEqual([
            ['23:55', 'Robot aspirateur', 'En retard : nouvel essai toutes les 30 secondes, pendant 10 minutes.'],
            ['23:58', 'Éteindre : Plafonnier', "En retard : une carte ne répond pas. S'éteindra à son retour, dans les 10 minutes."],
            ['00:05', 'Réveil en lumière : spot (carte grenier)', "En retard : la carte ne répond pas. La lumière montera à son retour, jusqu'à 10 minutes après 00:05."],
            ['00:10', 'Réveil en lumière : spot (carte grenier)', "La lumière monte en ce moment, jusqu'à 80 % à 00:10."],
            ['23:40', 'Réveil en lumière : spot (carte grenier)', 'Sauté : pas de réveil à 00:10 ce jour-là.']
        ]);
        expect(page.querySelectorAll('app-prevu .late').length).toBe(3);
        expect(page.querySelectorAll('app-prevu li.skipped').length).toBe(1);
    });

    it('saute un horaire ce soir seulement, dit ce qui est fait, et le rétablit', async () => {
        const soir: PrevuEvent = { kind: 'horaire', id: 'h1', on: '2030-01-15', day: '2030-01-15', time: '23:00', state: 'planned', action: 'ambiance', ambiance: 'a1', moment: '23:00' };
        const demain: PrevuEvent = { ...soir, on: '2030-01-16', day: '2030-01-16' };
        const nom = "Ambiance «\u00a0Bonne nuit\u00a0», aujourd'hui à 23:00";
        const lire = (events: PrevuEvent[], skipped: string[] = []) =>
            answer([], MAISON, undefined, [{ ...NUIT, skipped }], undefined, undefined, [], [], { ...RIEN, events });
        await lire([soir, demain]);
        await press(`Sauter : ${nom}`);
        // Un double appui n'envoie qu'un ordre.
        button(`Sauter : ${nom}`).click();
        expectCall('PUT', `${HORAIRES}/h1/skipped`, { day: '2030-01-15', isSkipped: true }).flush({ ...NUIT, skipped: ['2030-01-15'] });
        await wait();
        await lire([{ ...soir, state: 'skipped' }, demain], ['2030-01-15']);
        expect(text('[role=status]')).toBe(`Sauté : ${nom}.`);
        expect(prevuLines()).toEqual([
            ['23:00', 'Ambiance «\u00a0Bonne nuit\u00a0»', 'Sauté cette fois.'], ['23:00', 'Ambiance «\u00a0Bonne nuit\u00a0»']
        ]);
        expect([...page.querySelectorAll('app-prevu button')].map(b => b.textContent!.trim())).toEqual(['Rétablir', 'Sauter']);
        expect(page.textContent).toContain('Pas de lancement mardi 15 janvier.');

        await press(`Rétablir : ${nom}`);
        expectCall('PUT', `${HORAIRES}/h1/skipped`, { day: '2030-01-15', isSkipped: false }).flush(NUIT);
        await wait();
        await lire([soir, demain]);
        expect(text('[role=status]')).toBe(`Rétabli : ${nom}.`);
        expect(page.textContent).not.toContain('Pas de lancement');
    });

    it('saute un réveil, au jour de son heure et pas de sa première lueur ; un refus se lit', async () => {
        const reveil = { kind: 'reveil' as const, id: 'v1', on: '2030-01-17', day: '2030-01-16', time: '23:45', lamp: { card: 'demo', id: 'bande' }, brightness: 80, until: '00:15' };
        await answerPrevu([{ ...reveil, state: 'late' }]);
        await press('Sauter : Réveil en lumière : Bande LED, demain, mercredi 16 janvier à 23:45');
        expectCall('PUT', `${REVEILS}/v1/skipped`, { day: '2030-01-17', isSkipped: true })
            .flush({ message: "Trop tard : l'heure de ce réveil est passée" }, { status: 409, statusText: 'Conflict' });
        await wait();
        expect(text('[role=alert]')).toBe("Trop tard : l'heure de ce réveil est passée");
    });

    it('ni une minuterie, ni une pause, ni un réveil qui monte ne se sautent', async () => {
        const today = { day: '2030-01-15', state: 'planned' as const };
        await answerPrevu([
            { ...today, kind: 'minuterie', time: '13:30', lamp: null, room: 'Salon', plug: null }, { ...today, kind: 'pause', time: '15:00', room: 'Salon' },
            { ...today, state: 'rising', kind: 'reveil', id: 'v1', on: '2030-01-15', time: '16:00', lamp: { card: 'demo', id: 'bande' }, brightness: 80, until: '16:00' }
        ]);
        expect(prevuLines().length).toBe(3);
        expect(page.querySelectorAll('app-prevu button').length).toBe(0);
    });

    it('rien de prévu, ou mode absence : le dit', async () => {
        await answerPrevu([]);
        expect(text('app-prevu')).toContain('Rien de prévu.');
        expect(text('app-prevu')).not.toContain('Mode absence');
        await wait(5000);
        await answerPrevu([], true);
        expect(text('app-prevu')).toContain('Mode absence : aucun horaire ni réveil avant le retour.');
    });

    const CHAUD: RegleAir = {
        id: 'p1', sensor: { card: 'demo', id: 'cave' }, plug: { card: 'demo', id: 'ventilateur' }, measure: 'temperature', above: 26, isEnabled: true
    };
    const prise = (id: string, name: string, kind: PriseKind): Prise =>
        ({ card: 'demo', id, name, room: 'Cave', kind, isActive: false, wanted: null, isOnline: true, running: null });
    // La cave n'a qu'une température ; le grenier, les deux.
    async function answerAir(air: RegleAir[], prises = [prise('ventilateur', 'Ventilateur', 'fan'), prise('sec', 'Déshumidificateur', 'dehumidifier')], rooms: ReglesRoom[] = []) {
        api.expectOne(URL).flush({ regles: [], rooms, air });
        api.expectOne(HORAIRES).flush({ horaires: [] });
        api.expectOne(REVEILS).flush({ reveils: [] });
        api.expectOne(AMBIANCES).flush({ ambiances: [] });
        api.expectOne(ABSENCE).flush(MAISON);
        api.expectOne(CAPTEURS).flush({ capteurs: [capteur('cave', 'Cave', { temperature: 12 }), capteur('grenier', 'Grenier', { temperature: null, humidity: 50 })] });
        api.expectOne(LUMOS).flush({ lumos: [], prises });
        api.expectOne(SOLEIL).flush(HIVER);
        api.expectOne(PREVU).flush(RIEN);
        await wait();
    }
    const options = (label: string) => [...field<HTMLSelectElement>(label).options].map(option => option.textContent!.trim());

    it('prises : sans prise annoncée ni règle, rien ne s’affiche', async () => {
        await answerAir([], []);
        expect(button('Nouvelle règle de prise')).toBeUndefined();
    });

    it('règle de prise : lue, en pause avec sa pièce, désactivée', async () => {
        await answerAir([CHAUD], undefined, [{ room: 'Cave', minutesLeft: 90, regles: ['p1'] }]);
        expect(text('li h3')).toBe('Cave : trop chaud → Ventilateur');
        expect(text('li .summary')).toBe("S'allume au-dessus de 26\u00a0°C, s'éteint à 25\u00a0°C.");
        expect(text('li .offline')).toBe('En pause encore 1 h 30.');
        field('Active : Cave : trop chaud → Ventilateur').click();
        const { id, ...regle } = CHAUD;
        expectCall('PUT', `api/v1/air/${id}`, { ...regle, isEnabled: false }).flush({ ...CHAUD, isEnabled: false });
        await wait();
        expect(text('.done')).toBe('« Cave : trop chaud → Ventilateur » est désactivée.');
        // Relue aussitôt.
        await answerAir([{ ...CHAUD, isEnabled: false }]);
    });

    it('règle de prise : trop humide ne propose que les pièces qui le mesurent ; trop chaude, jamais le déshumidificateur', async () => {
        await answerAir([]);
        await press('Nouvelle règle de prise');
        expect(options('Pièce')).toEqual(['Cave', 'Grenier']);
        expect(options('Allumer')).toEqual(['Ventilateur (Cave)']);
        await set('Quand la pièce est', 'humidity');
        expect(options('Pièce')).toEqual(['Grenier']);
        expect(options('Allumer')).toEqual(['Ventilateur (Cave)', 'Déshumidificateur (Cave)']);
        expect(field('Au-dessus de').value).toBe('65');
        await set('Au-dessus de', '20');
        expect(button('Enregistrer').disabled).toBe(true);
        await set('Au-dessus de', '');
        expect(button('Enregistrer').disabled).toBe(true);
        await set('Au-dessus de', '70');
        expect(text('.hint')).toContain("S'allume au-dessus de 70\u00a0%, s'éteint à 65\u00a0%.");
        await set('Allumer', 'demo/sec');
        await press('Enregistrer');
        const regle = { sensor: { card: 'demo', id: 'grenier' }, plug: { card: 'demo', id: 'sec' }, measure: 'humidity', above: 70, isEnabled: true };
        expectCall('POST', 'api/v1/air', regle).flush({ id: 'p2', ...regle });
        await wait();
        expect(text('.done')).toBe('Règle enregistrée.');
        // Relue aussitôt.
        await answerAir([]);
    });

    it('règle de prise : modifiée carte débranchée sans changer de cible, refus montré, puis supprimée', async () => {
        await answerAir([{ ...CHAUD, plug: { card: 'loin', id: 'vieux' } }]);
        await press('Modifier : Cave : trop chaud → vieux (carte loin)');
        await set('Au-dessus de', '27.5');
        await press('Enregistrer');
        expectCall('PUT', 'api/v1/air/p1', { sensor: CHAUD.sensor, plug: { card: 'loin', id: 'vieux' }, measure: 'temperature', above: 27.5, isEnabled: true })
            .flush({ message: "Cette règle n'existe plus" }, { status: 400, statusText: 'Bad Request' });
        await wait();
        expect(text('[role=alert]')).toBe("Cette règle n'existe plus");
        await press('Supprimer');
        await press('Confirmer la suppression');
        expectCall('DELETE', 'api/v1/air/p1').flush(null);
        await wait();
        expect(text('.done')).toBe('Règle supprimée.');
        // Relue aussitôt.
        await answerAir([]);
    });

    it('API en panne : le dit, garde ce qui était affiché, et se remet seule', async () => {
        await answer([SALON]);
        await wait(5000);
        api.expectOne(URL).error(new ProgressEvent('error'));
        [HORAIRES, REVEILS, AMBIANCES, ABSENCE, CAPTEURS, LUMOS, SOLEIL, PREVU].forEach(url => api.expectOne(url));
        await wait();
        expect(text('[role=alert]')).toContain('ne répond pas');
        expect(text('li h2')).toBe('Salon → Plafonnier');
        await wait(5000);
        await answer([SALON]);
        expect(text('[role=alert]')).toBeNull();
    });
});
