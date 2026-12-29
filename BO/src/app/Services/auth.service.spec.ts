import { TestBed } from '@angular/core/testing';
import { fakeToken } from '../../testing/fake-token';
import { AuthService } from './auth.service';

describe('AuthService', () => {
    let service: AuthService;

    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
        service = TestBed.inject(AuthService);
    });

    it('sans jeton : ni connecté, ni administrateur', () => {
        expect(service.isLoggedIn()).toBe(false);
        expect(service.isAdmin()).toBe(false);
    });

    it('un jeton illisible ne connecte pas', () => {
        for (const token of ['', 'abc', 'a.b.c', 'a.%%%.c']) {
            sessionStorage.setItem('token', token);
            expect(service.isLoggedIn()).toBe(false);
            expect(service.isAdmin()).toBe(false);
        }
    });

    it("un jeton sans date d'expiration ne connecte pas", () => {
        sessionStorage.setItem('token', fakeToken({ expiresAt: undefined }));
        expect(service.isLoggedIn()).toBe(false);
    });

    it("lit l'expiration et le rôle", () => {
        const expiresAt = Date.now() + 60_000;
        sessionStorage.setItem('token', fakeToken({ expiresAt, isAdmin: true }));
        expect(service.isLoggedIn()).toBe(true);
        expect(service.isAdmin()).toBe(true);

        sessionStorage.setItem('token', fakeToken({ expiresAt }));
        expect(service.isAdmin()).toBe(false);
    });

    it("un jeton automatique expiré garde la page : l'API le fera renouveler", () => {
        sessionStorage.setItem('token', fakeToken({ expiresAt: Date.now() - 1, isAuto: true }));
        expect(service.isLoggedIn()).toBe(true);
        expect(service.isAuto()).toBe(true);
    });

    it('efface le mot de passe gardé par les anciennes versions', () => {
        localStorage.setItem('encryptedPwd', 'x');
        service.rememberEmail('membre@exemple.test');
        expect(service.getRememberedEmail()).toBe('membre@exemple.test');
        expect(localStorage.getItem('encryptedPwd')).toBeNull();
    });

    it('la déconnexion retire le jeton', () => {
        sessionStorage.setItem('token', fakeToken({ expiresAt: Date.now() + 60_000 }));
        service.logout();
        expect(service.isLoggedIn()).toBe(false);
    });
});
