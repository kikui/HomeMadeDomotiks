import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { User } from '../../Models/user.model';

const ALL = 'api/v1/user/all';
const INFOS = 'api/v1/server/infos';
const CHEF: User = { id: 'u1', email: 'admin@exemple.test', pseudo: 'admin', isAdmin: true };
const SECOND: User = { id: 'u2', email: 'second@exemple.test', pseudo: 'second', isAdmin: true };
const MEMBRE: User = { id: 'u3', email: 'membre@exemple.test', pseudo: 'membre', isAdmin: false };

// La page dans l'application, avec ses vraies routes ; l'API et l'horloge sont simulées.
describe('Page Comptes', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let router: Router;

    const text = (selector: string) => page.querySelector(selector)?.textContent?.trim() ?? null;
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('main button')]
        .find(b => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === label);
    const field = (label: string) => [...page.querySelectorAll('main label')]
        .find(l => l.querySelector('span')!.textContent === label)?.querySelector('input');

    async function wait(ms = 0) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function press(label: string) {
        button(label)!.click();
        await wait();
    }

    async function type(label: string, value: string) {
        const input = field(label)!;
        input.value = value;
        input.dispatchEvent(new Event('input'));
        await wait();
    }

    async function answer(users: User[]) {
        api.expectOne(ALL).flush({ users });
        await wait();
    }

    async function open(url: string, token = fakeToken({ id: 'u1', isAdmin: true, expiresAt: Date.now() + 3_600_000 })) {
        localStorage.setItem('token', token);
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
        api.verify();
    });

    it("s'ouvre depuis Infos pour un administrateur, et liste les comptes", async () => {
        await open('/infos');
        api.expectOne(INFOS).flush({ uptime: 5, database: 'up' });
        page.querySelector<HTMLElement>('main a[href="/comptes"]')!.click();
        await wait(10);
        await answer([CHEF, SECOND, MEMBRE]);

        expect([...page.querySelectorAll('h2')].map(h => h.textContent)).toEqual(['admin', 'second', 'membre']);
        expect(text('.summary')).toContain('Administrateur, le vôtre');
        // Son propre compte ne se supprime pas ; le mot de passe d'un autre administrateur n'appartient qu'à lui.
        expect(button('Supprimer : admin')).toBeUndefined();
        expect(button('Changer le mot de passe : admin')).toBeDefined();
        expect(button('Changer le mot de passe : second')).toBeUndefined();
        expect(button('Supprimer : second')).toBeDefined();
    });

    it('un compte simple ne voit ni le lien ni la page', async () => {
        await open('/comptes', fakeToken({ id: 'u3', isAdmin: false, expiresAt: Date.now() + 3_600_000 }));
        expect(router.url).toBe('/infos');
        api.expectOne(INFOS).flush({ uptime: 5, database: 'up' });
        await wait();
        expect(page.querySelector('a[href="/comptes"]')).toBeNull();
        api.expectNone(ALL);
    });

    it('crée un compte, bouton inactif tant que tout n’est pas rempli', async () => {
        await open('/comptes');
        await answer([CHEF]);
        await press('Nouveau compte');
        await type('Nom', ' Léa ');
        await type('Adresse e-mail', ' lea@exemple.test ');
        await type('Mot de passe', 'court');
        expect(button('Créer le compte')!.disabled).toBe(true);
        await type('Mot de passe', 'assez-long');
        await press('Créer le compte');

        const request = api.expectOne('api/v1/user/create');
        expect(request.request.body).toEqual({ email: 'lea@exemple.test', pseudo: 'Léa', password: 'assez-long' });
        request.flush({ ...MEMBRE, pseudo: 'Léa' });
        await wait();
        await answer([CHEF, { ...MEMBRE, pseudo: 'Léa' }]);
        expect(text('.done')).toBe('Le compte de Léa est créé.');
        expect(page.querySelectorAll('li').length).toBe(2);
    });

    it('création refusée : dit pourquoi et garde ce qui est tapé', async () => {
        await open('/comptes');
        await answer([CHEF]);
        await press('Nouveau compte');
        await type('Nom', 'Léa');
        await type('Adresse e-mail', 'admin@exemple.test');
        await type('Mot de passe', 'assez-long');
        await press('Créer le compte');
        api.expectOne('api/v1/user/create')
            .flush({ message: 'Cette adresse e-mail a déjà un compte.', status: 409 }, { status: 409, statusText: 'Conflict' });
        await wait();
        expect(text('[role=alert]')).toBe('Cette adresse e-mail a déjà un compte.');
        expect(field('Nom')!.value).toBe('Léa');
        expect(field('Mot de passe')!.value).toBe('assez-long');
    });

    it("change le mot de passe d'un membre, sans demander l'ancien", async () => {
        await open('/comptes');
        const token = localStorage.getItem('token');
        await answer([CHEF, MEMBRE]);
        await press('Changer le mot de passe : membre');
        expect(field('Mot de passe actuel')).toBeUndefined();
        const input = field('Nouveau mot de passe')!;
        expect(input.type).toBe('password');
        page.querySelector<HTMLInputElement>('.check input')!.click();
        await wait();
        expect(input.type).toBe('text');
        await type('Nouveau mot de passe', 'assez-long');
        await press('Changer');
        const request = api.expectOne('api/v1/user/u3/password');
        expect([request.request.method, request.request.body]).toEqual(['PUT', { password: 'assez-long', current: undefined }]);
        request.flush({ token: null });
        await wait();
        await answer([CHEF, MEMBRE]);
        expect(text('.done')).toContain('Le mot de passe de membre est changé.');
        expect(localStorage.getItem('token')).toBe(token);
    });

    it("change le sien : l'actuel est demandé, et le jeton neuf remplace l'ancien", async () => {
        await open('/comptes');
        await answer([CHEF]);
        await press('Changer le mot de passe : admin');
        await type('Nouveau mot de passe', 'assez-long');
        expect(button('Changer')!.disabled).toBe(true);
        await type('Mot de passe actuel', 'faux');
        await press('Changer');
        api.expectOne('api/v1/user/u1/password')
            .flush({ message: 'Le mot de passe actuel n’est pas le bon.', status: 403 }, { status: 403, statusText: 'Forbidden' });
        await wait();
        expect(text('[role=alert]')).toBe('Le mot de passe actuel n’est pas le bon.');
        expect(router.url).toBe('/comptes');

        await type('Mot de passe actuel', 'demo');
        await press('Changer');
        const fresh = fakeToken({ id: 'u1', isAdmin: true, expiresAt: Date.now() + 3_000_000 });
        const request = api.expectOne('api/v1/user/u1/password');
        expect(request.request.body).toEqual({ password: 'assez-long', current: 'demo' });
        request.flush({ token: fresh });
        await wait();
        const list = api.expectOne(ALL);
        expect(list.request.headers.get('Authorization')).toBe(`Bearer ${fresh}`);
        list.flush({ users: [CHEF] });
        await wait();
        expect(localStorage.getItem('token')).toBe(fresh);
        expect(sessionStorage.getItem('token')).toBeNull();
    });

    it('supprime un compte après confirmation', async () => {
        await open('/comptes');
        await answer([CHEF, MEMBRE]);
        await press('Supprimer : membre');
        api.expectNone('api/v1/user/u3');
        expect(text('.removal')).toContain('déconnectés aussitôt');
        await press('Annuler');
        expect(page.querySelector('.removal')).toBeNull();
        await press('Supprimer : membre');
        await press('Confirmer la suppression');
        const request = api.expectOne('api/v1/user/u3');
        expect(request.request.method).toBe('DELETE');
        request.flush(null, { status: 204, statusText: 'No Content' });
        await wait();
        await answer([CHEF]);
        expect(text('.done')).toBe('Le compte de membre est supprimé.');
        expect(page.querySelectorAll('li').length).toBe(1);
    });

    it("déjà supprimé depuis un autre appareil : le dit et relit la liste", async () => {
        await open('/comptes');
        await answer([CHEF, MEMBRE]);
        await press('Supprimer : membre');
        await press('Confirmer la suppression');
        api.expectOne('api/v1/user/u3').flush({ message: 'Ce compte n’existe plus.', status: 404 }, { status: 404, statusText: 'Not Found' });
        await wait();
        await answer([CHEF]);
        expect(text('[role=alert]')).toBe('Ce compte n’existe plus.');
        expect(page.querySelectorAll('li').length).toBe(1);
    });

    it("API en panne : le dit, et « Réessayer » relit la liste", async () => {
        await open('/comptes');
        api.expectOne(ALL).error(new ProgressEvent('error'));
        await wait();
        expect(text('[role=alert]')).toContain('ne répond pas');
        await press('Réessayer');
        await answer([CHEF]);
        expect(page.querySelector('[role=alert]')).toBeNull();
    });
});
