import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import { clearToken, decodeToken, getToken, TokenUser } from '../Models/token.model';

@Injectable({
    providedIn: 'root'
})
export class AuthService {

    private httpClient = inject(HttpClient);

    // « Se souvenir de moi » : seul l'e-mail reste dans le navigateur, jamais le mot de passe.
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

    login(email: string, password: string): Observable<TokenUser> {
        return this.httpClient.post<TokenUser>(API_URL + '/user/login', { email, password });
    }

    // L'e-mail de « Se souvenir de moi » reste : il sert justement à se reconnecter.
    logout() {
        clearToken();
    }

    isLoggedIn(): boolean {
        const token = decodeToken(getToken());
        return token !== null && Date.now() < token.expiresAt;
    }

    isAdmin(): boolean {
        return decodeToken(getToken())?.isAdmin === true;
    }
}
