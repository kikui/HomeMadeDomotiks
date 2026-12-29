import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { homePage } from './last-page';
import { AuthService } from './Services/auth.service';

// Sans connexion valide : la page de connexion, qui ramène ensuite à la page demandée.
export const authGuard: CanActivateFn = (route, state) =>
    inject(AuthService).isLoggedIn()
    || inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });

// Les pages d'administrateur, après authGuard. L'API refuserait de toute façon : c'est seulement pour ne pas montrer une page vide.
export const adminGuard: CanActivateFn = () =>
    inject(AuthService).isAdmin() || inject(Router).createUrlTree(['/infos']);

// Devant la page de connexion, où mène aussi l'ouverture de l'application : elle ne se montre que sans connexion gardée, et si
// le serveur veut un mot de passe ou ne répond pas.
export const loginGuard: CanActivateFn = (route) => {
    const auth = inject(AuthService);
    const router = inject(Router);
    const page = router.parseUrl(route.queryParamMap.get('returnUrl') || homePage(router));
    if (auth.isLoggedIn()) return page;
    return auth.autoLogin().pipe(map(result => result === 'ok' ? page : true));
};
