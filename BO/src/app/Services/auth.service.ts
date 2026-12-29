import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { getToken, Token, TokenUser } from '../Models/token.model';
import { JwtHelperService } from '@auth0/angular-jwt';
import * as moment from 'moment';
import { environment } from 'src/environments/environment';

@Injectable({
    providedIn: 'root'
})
export class AuthService {

    private authUrl = environment.apiVersion + '/user/login';

    private helper: JwtHelperService;

    constructor(private httpClient: HttpClient) {
        this.helper = new JwtHelperService();
    }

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

    login(email: string, pwd: string): Observable<TokenUser> {
        return this.httpClient
            .post<TokenUser>(environment.apiUrl + this.authUrl, { email: email, password: pwd })
    }

    logout() {
        sessionStorage.clear();
        this.forgetEmail();
    }

    public isLoggedIn() {
        let expiration = this.getExpiration();
        if(expiration === null) return false;
        return moment().isBefore(expiration);
    }

    getExpiration() {
        const decodedToken = this.helper.decodeToken(getToken());
        if (decodedToken === null) return null
        return moment(decodedToken.expiresAt);
    }

    public isAdmin(): boolean {
        const decodedToken = this.helper.decodeToken(getToken());
        return decodedToken.isAdmin === true;
    }
}
