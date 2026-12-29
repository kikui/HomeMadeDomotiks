import { Routes } from '@angular/router';
import { authGuard } from './auth.guard';
import { InfoServerComponent } from './Core/infoServer/infoServer.component';
import { LoginComponent } from './Core/login/login.component';

export const routes: Routes = [
    { path: '', pathMatch: 'full', redirectTo: 'login' },
    { path: 'login', component: LoginComponent },
    { path: 'infos', canActivate: [authGuard], component: InfoServerComponent },
    // À venir : lumos et karma, derrière authGuard aussi.
    { path: '**', redirectTo: 'login' }
];
