import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './Services/auth.service';

// Sans connexion valide : la page de connexion, qui ramène ensuite à la page demandée.
export const authGuard: CanActivateFn = (route, state) =>
    inject(AuthService).isLoggedIn()
    || inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
