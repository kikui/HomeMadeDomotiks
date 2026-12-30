import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Alerte } from '../../Models/alerte.model';
import { AlerteService } from '../../Services/alerte.service';
import { Action } from '../action';
import { formatSince } from './mesures';

const keyOf = ({ card, id, kind }: Alerte) => `${card}/${id}/${kind}`;

// Ce qui sort de l'ordinaire dans la maison, en haut de la page Capteurs.
@Component({
    selector: 'app-alertes',
    imports: [MatButtonModule],
    templateUrl: './alertes.component.html',
    styleUrl: './alertes.component.scss'
})
export class AlertesComponent {

    private alerteService = inject(AlerteService);
    readonly action = new Action(inject(DestroyRef), () => this.alerteService.reload());

    readonly alertes = computed(() => this.alerteService.state()?.alertes ?? []);
    readonly keyOf = keyOf;
    // Le capteur qu'on s'apprête à oublier.
    readonly confirming = signal('');

    text({ room, label, detail, since }: Alerte): string {
        // Un nombre et son unité ne se séparent pas en fin de ligne.
        const measured = detail ? ` (${detail.replace(/ (?=[%°])/g, '\u00a0')})` : '';
        return `${room} : ${label}${measured}, depuis ${formatSince(Date.now() - Date.parse(since))}.`;
    }

    ask(alerte: Alerte) {
        this.action.clear();
        this.confirming.set(keyOf(alerte));
    }

    forget(alerte: Alerte) {
        this.action.run(this.alerteService.forget(alerte), () => {
            this.confirming.set('');
            this.action.done.set(`« ${alerte.room} » est oublié.`);
            this.alerteService.reload();
        });
    }
}
