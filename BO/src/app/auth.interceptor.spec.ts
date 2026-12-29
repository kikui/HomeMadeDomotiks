import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { authInterceptor } from './auth.interceptor';

describe('authInterceptor', () => {
    let http: HttpClient;
    let api: HttpTestingController;

    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
        TestBed.configureTestingModule({
            providers: [provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter([])]
        });
        http = TestBed.inject(HttpClient);
        api = TestBed.inject(HttpTestingController);
    });

    const sent = (url: string) => {
        http.get(url).subscribe({ error: () => {} });
        return api.expectOne(url);
    };

    it("n'ajoute rien sans jeton, ni aux adresses hors de l'API", () => {
        expect(sent('api/v1/user/all').request.headers.has('Authorization')).toBe(false);
        sessionStorage.setItem('token', 'jeton');
        for (const url of ['https://exemple.test/api/v1/x', 'api/v10/x', '/image.png']) {
            expect(sent(url).request.headers.has('Authorization')).toBe(false);
        }
        expect(sent('api/v1/user/all').request.headers.get('Authorization')).toBe('Bearer jeton');
    });

    it('un droit manquant ou une panne ne déconnecte pas', () => {
        const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
        sessionStorage.setItem('token', 'jeton');
        for (const status of [403, 500]) sent('api/v1/user/all').flush('', { status, statusText: 'Refus' });
        expect(sessionStorage.getItem('token')).toBe('jeton');
        expect(navigate).not.toHaveBeenCalled();
    });

    it("un refus en retard n'efface pas une connexion plus récente", () => {
        sessionStorage.setItem('token', 'ancien');
        const late = sent('api/v1/user/all');
        sessionStorage.setItem('token', 'nouveau');
        late.flush('', { status: 401, statusText: 'Unauthorized' });
        expect(sessionStorage.getItem('token')).toBe('nouveau');
    });
});
