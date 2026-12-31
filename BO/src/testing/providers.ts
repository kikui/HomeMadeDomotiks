import { Injectable, signal } from '@angular/core';
import { NEVER } from 'rxjs';
import { AlerteService } from '../app/Services/alerte.service';
import { RetourService } from '../app/Services/retour.service';
import { VoixService } from '../app/Services/voix.service';

// Pour tous les tests (angular.json) : le menu relit les alertes, le dernier retour et la commande vocale sur chaque page, et chaque test aurait à répondre à ces appels.
// Un test de l'un d'eux reprend le vrai : { provide: AlerteService, useClass: AlerteService }.
class QuietAlerteService {
    readonly state = signal(null);
    readonly lumos = signal([]);
    readonly sensors = signal([]);
    readonly robot = signal([]);
    readonly door = signal([]);
    readonly plugHours = signal(undefined);
    readonly passages = signal(undefined);
    seuilsOf = () => null;
    watch = () => NEVER;
    reload = () => { };
}

class QuietRetourService {
    readonly shown = signal(null);
    watch = () => NEVER;
    reload = () => { };
    close = () => { };
}

@Injectable()
class QuietVoixService extends VoixService {
    override get() {
        return NEVER;
    }
}

export default [
    { provide: AlerteService, useClass: QuietAlerteService },
    { provide: RetourService, useClass: QuietRetourService },
    { provide: VoixService, useClass: QuietVoixService }
];
