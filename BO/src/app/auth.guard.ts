import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { AuthService } from './Services/auth.service';

// Sans connexion valide : la page de connexion, qui ramène ensuite à la page demandée.
export const authGuard: CanActivateFn = (route, state) =>
    inject(AuthService).isLoggedIn()
    || inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });

// Devant la page de connexion : elle ne s'ouvre que si le serveur veut un mot de passe, ou ne répond pas.
export const loginGuard: CanActivateFn = (route) => {
    const auth = inject(AuthService);
    const page = inject(Router).parseUrl(route.queryParamMap.get('returnUrl') || '/infos');
    if (auth.isAuto()) return page;
    return auth.autoLogin().pipe(map(result => result === 'ok' ? page : true));
};
