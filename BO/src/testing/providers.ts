import { Injectable, signal } from '@angular/core';
import { NEVER } from 'rxjs';
import { AlerteService } from '../app/Services/alerte.service';
import { VoixService } from '../app/Services/voix.service';

// Pour tous les tests (angular.json) : le menu relit les alertes et la commande vocale sur chaque page, et chaque test aurait à répondre à ces appels.
// Un test de l'un ou de l'autre reprend le vrai : { provide: AlerteService, useClass: AlerteService }.
class QuietAlerteService {
    readonly state = signal(null);
    readonly lumos = signal([]);
    readonly sensors = signal([]);
    readonly robot = signal([]);
    readonly door = signal([]);
    readonly plugHours = signal(undefined);
    seuilsOf = () => null;
    watch = () => NEVER;
    reload = () => { };
}

@Injectable()
class QuietVoixService extends VoixService {
    override get() {
        return NEVER;
    }
}

export default [
    { provide: AlerteService, useClass: QuietAlerteService },
    { provide: VoixService, useClass: QuietVoixService }
];
