import { Routes } from '@angular/router';
import { adminGuard, authGuard, loginGuard } from './auth.guard';
import { AmbiancesComponent } from './Core/ambiances/ambiances.component';
import { CapteursComponent } from './Core/capteurs/capteurs.component';
import { ComptesComponent } from './Core/comptes/comptes.component';
import { InfoServerComponent } from './Core/infoServer/infoServer.component';
import { JournalComponent } from './Core/journal/journal.component';
import { LoginComponent } from './Core/login/login.component';
import { LumosComponent } from './Core/lumos/lumos.component';
import { MenuComponent } from './Core/menu/menu.component';
import { MotDePasseComponent } from './Core/mot-de-passe/mot-de-passe.component';
import { PorteComponent } from './Core/porte/porte.component';
import { ReglagesComponent } from './Core/reglages/reglages.component';
import { ReglesComponent } from './Core/regles/regles.component';
import { RobotComponent } from './Core/robot/robot.component';
import { VoixComponent } from './Core/voix/voix.component';

export const routes: Routes = [
    { path: '', pathMatch: 'full', redirectTo: 'login' },
    { path: 'login', component: LoginComponent, canActivate: [loginGuard] },
    {
        path: '',
        component: MenuComponent,
        // canActivateChild : la connexion est revérifiée à chaque changement de page, pas seulement à la première.
        canActivateChild: [authGuard],
        children: [
            { path: 'infos', component: InfoServerComponent },
            { path: 'comptes', component: ComptesComponent, canActivate: [adminGuard] },
            { path: 'reglages', component: ReglagesComponent, canActivate: [adminGuard] },
            { path: 'mot-de-passe', component: MotDePasseComponent },
            { path: 'lumos', component: LumosComponent },
            { path: 'ambiances', component: AmbiancesComponent },
            { path: 'capteurs', component: CapteursComponent },
            { path: 'regles', component: ReglesComponent },
            { path: 'robot', component: RobotComponent },
            { path: 'porte', component: PorteComponent },
            { path: 'journal', component: JournalComponent },
            { path: 'voix', component: VoixComponent }
        ]
    },
    { path: '**', redirectTo: 'login' }
];
