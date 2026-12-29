import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { catchError, finalize, map, Observable, of, share, tap, timeout } from 'rxjs';
import { API_URL } from '../api';
import { clearToken, decodeToken, getToken, saveToken, TokenUser } from '../Models/token.model';

export const AUTO_LOGIN_URL = API_URL + '/user/login/auto';
const TIMEOUT_MS = 5000;

// ok : connecté ; off : le serveur veut un mot de passe ; down : on ne sait pas, à redemander.
export type AutoLogin = 'ok' | 'off' | 'down';

@Injectable({
    providedIn: 'root'
})
export class AuthService {

    private httpClient = inject(HttpClient);
    private asking?: Observable<AutoLogin>;

    // Pourquoi la dernière demande de connexion automatique n'a pas eu de réponse claire ; vide sinon.
    readonly outage = signal('');
    // Le serveur connecte sans mot de passe, d'après sa dernière réponse.
    readonly allowed = signal(false);

    // « Rester connecté » : l'e-mail et le jeton restent dans le navigateur, jamais le mot de passe.
    getRememberedEmail(): string | null {
        // Efface ce que les anciennes versions gardaient, mot de passe compris.
        localStorage.removeItem('rememberMe');
        localStorage.removeItem('encryptedMail');
        localStorage.removeItem('encryptedPwd');
        return localStorage.getItem('rememberedEmail');
    }

    rememberEmail(email: string) {
        localStorage.setItem('rememberedEmail', email);
    }

    forgetEmail() {
        localStorage.removeItem('rememberedEmail');
    }

    // remember : rester connecté après la fermeture de l'application (30 jours, fixés par l'API).
    login(email: string, password: string, remember: boolean): Observable<TokenUser> {
        return this.httpClient.post<TokenUser>(API_URL + '/user/login', { email, password, remember }).pipe(
            tap(({ token }) => saveToken(token, remember))
        );
    }

    // Demande un jeton sans mot de passe. Plusieurs demandes en même temps n'en font qu'une.
    autoLogin(): Observable<AutoLogin> {
        return this.asking ??= this.httpClient.post<TokenUser>(AUTO_LOGIN_URL, {}).pipe(
            timeout(TIMEOUT_MS),
            map(({ token }): AutoLogin => {
                saveToken(token, true);
                this.outage.set('');
                this.allowed.set(true);
                return 'ok';
            }),
            catchError((err: HttpErrorResponse) => {
                // 404 : une API d'avant la connexion automatique.
                const off = err.status === 403 || err.status === 404;
                this.outage.set(off ? '' : err.status === 409 && err.error?.message || "L'API ne répond pas.");
                if (off) this.allowed.set(false);
                return of<AutoLogin>(off ? 'off' : 'down');
            }),
            finalize(() => this.asking = undefined),
            share()
        );
    }

    // L'e-mail de « Rester connecté » reste : il sert justement à se reconnecter.
    logout() {
        clearToken();
    }

    isLoggedIn(): boolean {
        const token = decodeToken(getToken());
        // Un jeton automatique expiré se renouvelle au premier refus de l'API, sans quitter la page (auth.interceptor.ts).
        return token !== null && (token.isAuto === true || Date.now() < token.expiresAt);
    }

    isAuto(): boolean {
        return decodeToken(getToken())?.isAuto === true;
    }

    userId(): string | null {
        return decodeToken(getToken())?.id ?? null;
    }

    isAdmin(): boolean {
        return decodeToken(getToken())?.isAdmin === true;
    }
}
