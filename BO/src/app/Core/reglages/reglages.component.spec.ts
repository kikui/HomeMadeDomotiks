import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { Change, Changes, Reglages } from '../../Models/reglages.model';

const URL_REGLAGES = 'api/v1/reglages';
const APERCU = `${URL_REGLAGES}/apercu`;
const INFOS = 'api/v1/server/infos';
const FICHIER: Reglages = { type: 'maison-reglages', version: 1, savedAt: '2030-01-15T12:00:00.000Z' };

const change = (changes: Partial<Change> = {}): Change => ({ same: 0, changed: 0, added: 0, removed: 0, ...changes });
const PAREIL = change({ same: 1 });
const RIEN: Changes = {
    ambiances: PAREIL, regles: PAREIL, air: change(), horaires: PAREIL, reveils: PAREIL, seuils: PAREIL, absence: PAREIL, porte: PAREIL, prises: PAREIL, passages: PAREIL
};

// La page dans l'application, avec ses vraies routes ; l'API et l'horloge sont simulées.
describe('Page Réglages', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let router: Router;

    const text = (selector: string) => page.querySelector(selector)?.textContent?.trim() ?? null;
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('main button')].find(b => b.textContent!.trim() === label);
    const lines = () => [...page.querySelectorAll('dl > div')].map(div => [...div.children].map(child => child.textContent).join(' : '));

    async function wait(ms = 0) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function press(label: string) {
        button(label)!.click();
        await wait();
    }

    async function choose(content: string, size?: number) {
        const file = new File([content], 'copie.json', { type: 'application/json' });
        // jsdom ne sait pas toujours lire un fichier.
        Object.defineProperty(file, 'text', { value: async () => content });
        if (size) Object.defineProperty(file, 'size', { value: size });
        const input = page.querySelector<HTMLInputElement>('input[type=file]')!;
        Object.defineProperty(input, 'files', { value: [file], configurable: true });
        input.dispatchEvent(new Event('change'));
        await wait();
    }

    async function open(url = '/reglages', isAdmin = true) {
        localStorage.setItem('token', fakeToken({ id: 'u1', isAdmin, expiresAt: Date.now() + 3_600_000 }));
        fixture = TestBed.createComponent(AppComponent);
        page = fixture.nativeElement;
        router.navigateByUrl(url);
        await wait(10);
    }

    beforeEach(() => {
        vi.useFakeTimers();
        sessionStorage.clear();
        localStorage.clear();
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes)
            ]
        });
        api = TestBed.inject(HttpTestingController);
        router = TestBed.inject(Router);
    });

    afterEach(() => {
        fixture.destroy();
        vi.useRealTimers();
        vi.restoreAllMocks();
        api.verify();
    });

    it("s'ouvre depuis Infos pour un administrateur", async () => {
        await open('/infos');
        api.expectOne(INFOS).flush({ uptime: 5, database: 'up' });
        await wait();
        page.querySelector<HTMLElement>('main a[href="/reglages"]')!.click();
        await wait(10);
        expect(text('h1')).toBe('Enregistrer les réglages');
    });

    it('un compte simple ne voit ni le lien ni la page', async () => {
        await open('/reglages', false);
        expect(router.url).toBe('/infos');
        api.expectOne(INFOS).flush({ uptime: 5, database: 'up' });
        await wait();
        expect(page.querySelector('a[href="/reglages"]')).toBeNull();
    });

    it('enregistre le fichier rendu par l’API, daté', async () => {
        await open();
        let blob: Blob | undefined;
        URL.createObjectURL = vi.fn((one: Blob) => {
            blob = one;
            return 'blob:copie';
        });
        URL.revokeObjectURL = vi.fn();
        let name = '';
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { name = this.download; });
        await press('Enregistrer dans un fichier');
        api.expectOne(URL_REGLAGES).flush(FICHIER);
        await wait();
        expect(name).toBe('maison-reglages-2030-01-15.json');
        expect(blob!.size).toBe(JSON.stringify(FICHIER, null, 2).length);
        expect(text('.done')).toBe('Réglages enregistrés : maison-reglages-2030-01-15.json');
    });

    it('montre ce qui changerait, remet après confirmation, puis revient en arrière', async () => {
        await open();
        await choose(JSON.stringify(FICHIER));
        const look = api.expectOne(APERCU);
        expect(look.request.body).toEqual(FICHIER);
        look.flush({ changes: { ...RIEN, ambiances: change({ added: 1, changed: 2, removed: 1, same: 3 }), horaires: change({ removed: 2 }), porte: change({ changed: 1 }) } });
        await wait();
        expect(text('.file')).toContain('copie.json');
        expect(text('.file')).toContain('15/01/2030');
        expect(lines()).toEqual([
            'Ambiances : 1 ajoutée, 2 changées, 1 supprimée, 3 inchangées', 'Règles de présence : 1 inchangée', 'Règles des prises : aucune',
            'Horaires : 2 supprimés', 'Réveils : 1 inchangé', 'Seuils des pièces : 1 inchangé', 'Mode absence : inchangé', 'Verrouillage de la porte : changé', 'Prises oubliées : inchangé', 'Prévenir pendant une absence : inchangé'
        ]);

        await press('Remettre ces réglages');
        const restore = api.expectOne(URL_REGLAGES);
        expect([restore.request.method, restore.request.body]).toEqual(['PUT', FICHIER]);
        const avant = { ...FICHIER, savedAt: '2030-02-01T12:00:00.000Z' };
        restore.flush({ changes: RIEN, before: avant });
        await wait();
        expect(text('.done')).toBe('Réglages remis.');
        expect(page.querySelector('dl')).toBeNull();

        await press("Revenir aux réglages d'avant");
        const undo = api.expectOne(URL_REGLAGES);
        expect(undo.request.body).toEqual(avant);
        undo.flush({ changes: RIEN, before: FICHIER });
        await wait();
        expect(text('.done')).toBe("Les réglages d'avant sont revenus.");
        expect(button("Revenir aux réglages d'avant")).toBeUndefined();
    });

    it('annuler ne remet rien ; déjà les mêmes : rien à remettre', async () => {
        await open();
        await choose(JSON.stringify(FICHIER));
        api.expectOne(APERCU).flush({ changes: { ...RIEN, regles: change({ added: 1 }) } });
        await wait();
        await press('Annuler');
        expect(button('Choisir un fichier')).toBeDefined();
        await choose(JSON.stringify(FICHIER));
        api.expectOne(APERCU).flush({ changes: RIEN });
        await wait();
        expect(page.textContent).toContain('déjà ceux de la maison');
        expect(button('Remettre ces réglages')).toBeUndefined();
    });

    it('un autre fichier, ou trop gros : le dit sans appeler l’API', async () => {
        await open();
        await choose('ceci n’est pas du JSON');
        expect(text('[role=alert]')).toContain("n'est pas un fichier de réglages");
        await choose('{}', 2_000_000);
        expect(text('[role=alert]')).toContain('trop gros');
    });

    it('refus de l’API montré tel quel ; panne pendant la remise : le fichier reste choisi', async () => {
        await open();
        await choose('{}');
        api.expectOne(APERCU).flush({ message: 'Règle n° 2 du fichier : abîmée', status: 400 }, { status: 400, statusText: 'Bad Request' });
        await wait();
        expect(text('[role=alert]')).toBe('Règle n° 2 du fichier : abîmée');
        await choose(JSON.stringify(FICHIER));
        api.expectOne(APERCU).flush({ changes: { ...RIEN, regles: change({ added: 1 }) } });
        await wait();
        await press('Remettre ces réglages');
        api.expectOne(URL_REGLAGES).error(new ProgressEvent('error'));
        await wait();
        expect(text('[role=alert]')).toContain('ne répond pas');
        expect(button('Remettre ces réglages')!.disabled).toBe(false);
    });
});
