import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { tap } from 'rxjs';
import { API_URL } from './api';
import { clearToken, getToken } from './Models/token.model';

// Joint le jeton aux appels à l'API, et à elle seule. L'API refuse le jeton (401) : retour à la connexion, qui ramène
// ensuite à la page en cours.
export const authInterceptor: HttpInterceptorFn = (req, next) => {
    const token = getToken();
    if (!token || !req.url.startsWith(API_URL + '/')) return next(req);

    const router = inject(Router);
    return next(req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })).pipe(tap({
        error: (err: HttpErrorResponse) => {
            // Une réponse en retard ne doit pas effacer le jeton d'une connexion plus récente.
            if (err.status !== 401 || getToken() !== token) return;
            clearToken();
            router.navigate(['/login'], { queryParams: { returnUrl: router.url } });
        }
    }));
};
