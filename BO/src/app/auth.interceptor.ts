import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';
import { API_URL } from './api';
import { clearToken, getToken } from './Models/token.model';
import { AUTO_LOGIN_URL, AuthService } from './Services/auth.service';

// Joint le jeton aux appels à l'API, et à elle seule. L'API refuse le jeton (401) : s'il avait été donné sans mot de passe,
// on en prend un autre et l'appel repart, sans rien montrer ; sinon, retour à la connexion, qui ramène à la page en cours.
export const authInterceptor: HttpInterceptorFn = (req, next) => {
    const token = getToken();
    if (!req.url.startsWith(API_URL + '/') || req.url === AUTO_LOGIN_URL) return next(req);

    const router = inject(Router);
    const auth = inject(AuthService);
    const send = (value: string) => next(req.clone({ setHeaders: { Authorization: `Bearer ${value}` } }));
    const toLogin = () => {
        if (token) clearToken(token);
        router.navigate(['/login'], { queryParams: { returnUrl: router.url } });
    };

    // Plus de jeton : un autre onglet s'est déconnecté.
    if (!token) {
        return next(req).pipe(catchError((err: HttpErrorResponse) => {
            if (err.status === 401 && !getToken()) toLogin();
            return throwError(() => err);
        }));
    }

    return send(token).pipe(catchError((err: HttpErrorResponse) => {
        if (err.status !== 401) return throwError(() => err);
        const current = getToken();
        if (current !== token) {
            // Une réponse en retard ne doit pas effacer le jeton d'une connexion plus récente.
            return current && auth.isAuto() ? send(current) : throwError(() => err);
        }
        if (!auth.isAuto()) {
            toLogin();
            return throwError(() => err);
        }
        return auth.autoLogin().pipe(switchMap(result => {
            if (result === 'ok') return send(getToken()!);
            if (result === 'off') {
                // Plusieurs appels refusés ensemble : un seul retour à la connexion.
                if (getToken() === token) toLogin();
                return throwError(() => err);
            }
            // Le serveur ne répond plus : une panne pour la page, qui réessaiera ; le jeton reste pour la prochaine fois.
            return throwError(() => new HttpErrorResponse({ status: 0, url: req.url }));
        }));
    }));
};
