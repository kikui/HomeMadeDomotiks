import { signal } from '@angular/core';
import { NEVER } from 'rxjs';
import { AlerteService } from '../app/Services/alerte.service';

// Pour tous les tests (angular.json) : le menu relit les alertes sur chaque page, et chaque test aurait à répondre à cet appel.
// Un test des alertes reprend le vrai : { provide: AlerteService, useClass: AlerteService }.
class QuietAlerteService {
    readonly state = signal(null);
    watch = () => NEVER;
    reload = () => { };
}

export default [{ provide: AlerteService, useClass: QuietAlerteService }];
