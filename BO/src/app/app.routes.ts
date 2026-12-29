import { Routes } from '@angular/router';
import { authGuard } from './auth.guard';
import { InfoServerComponent } from './Core/infoServer/infoServer.component';
import { LoginComponent } from './Core/login/login.component';
import { LumosComponent } from './Core/lumos/lumos.component';

export const routes: Routes = [
    { path: '', pathMatch: 'full', redirectTo: 'login' },
    { path: 'login', component: LoginComponent },
    { path: 'infos', canActivate: [authGuard], component: InfoServerComponent },
    { path: 'lumos', canActivate: [authGuard], component: LumosComponent },
    { path: '**', redirectTo: 'login' }
];
