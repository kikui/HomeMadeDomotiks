import { Routes } from '@angular/router';
import { authGuard } from './auth.guard';
import { InfoServerComponent } from './Core/infoServer/infoServer.component';
import { LoginComponent } from './Core/login/login.component';
import { LumosComponent } from './Core/lumos/lumos.component';
import { MenuComponent } from './Core/menu/menu.component';

export const routes: Routes = [
    { path: '', pathMatch: 'full', redirectTo: 'login' },
    { path: 'login', component: LoginComponent },
    {
        path: '',
        component: MenuComponent,
        // canActivateChild : la connexion est revérifiée à chaque changement de page, pas seulement à la première.
        canActivateChild: [authGuard],
        children: [
            { path: 'infos', component: InfoServerComponent },
            { path: 'lumos', component: LumosComponent }
        ]
    },
    { path: '**', redirectTo: 'login' }
];
