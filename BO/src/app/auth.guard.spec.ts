import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { authGuard } from './auth.guard';
import { fakeToken } from '../testing/fake-token';

@Component({ template: '' })
class PageComponent {}

describe('authGuard', () => {
    async function open(url: string) {
        TestBed.configureTestingModule({
            providers: [provideRouter([
                { path: 'login', component: PageComponent },
                { path: 'infos', canActivate: [authGuard], component: PageComponent }
            ])]
        });
        await RouterTestingHarness.create(url);
        return TestBed.inject(Router).url;
    }

    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
    });

    it('renvoie à la connexion, en gardant la page demandée', async () => {
        expect(await open('/infos?jour=1')).toBe('/login?returnUrl=%2Finfos%3Fjour%3D1');
    });

    it('laisse passer un compte connecté', async () => {
        sessionStorage.setItem('token', fakeToken({ expiresAt: Date.now() + 60_000 }));
        expect(await open('/infos')).toBe('/infos');
    });

    it('refuse un jeton expiré', async () => {
        sessionStorage.setItem('token', fakeToken({ expiresAt: Date.now() - 1 }));
        expect(await open('/infos')).toBe('/login?returnUrl=%2Finfos');
    });
});
