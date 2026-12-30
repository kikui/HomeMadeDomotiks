import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Alerte } from '../../Models/alerte.model';
import { AlerteService } from '../../Services/alerte.service';
import { Action } from '../action';
import { formatSince } from './mesures';

// Un nom ne se coupe pas entre deux guillemets.
const nameOf = ({ card, room }: Alerte) => room ?? `Carte «\u00a0${card}\u00a0»`;
const keyOf = ({ card, id, kind }: Alerte) => `${card}/${id}/${kind}`;

// Ce qui sort de l'ordinaire dans la maison : les cartes de lampes en haut de la page Lumos, le reste en haut de la page Capteurs.
@Component({
    selector: 'app-alertes',
    imports: [MatButtonModule],
    templateUrl: './alertes.component.html',
    styleUrl: './alertes.component.scss'
})
export class AlertesComponent {

    private alerteService = inject(AlerteService);
    readonly action = new Action(inject(DestroyRef), () => this.alerteService.reload());

    readonly about = input.required<'cards' | 'sensors'>();
    readonly alertes = computed((): Alerte[] => this.alerteService[this.about()]());
    readonly keyOf = keyOf;
    readonly nameOf = nameOf;
    // Le capteur ou la carte qu'on s'apprête à oublier.
    readonly confirming = signal('');

    text(alerte: Alerte): string {
        const { label, detail, since } = alerte;
        // Un nombre et son unité ne se séparent pas en fin de ligne.
        const measured = detail ? ` (${detail.replace(/ (?=[%°])/g, '\u00a0')})` : '';
        return `${nameOf(alerte)} : ${label}${measured}, depuis ${formatSince(Date.now() - Date.parse(since))}.`;
    }

    // « Plafonnier (Salon), Applique »
    lamps(alerte: Alerte): string {
        return alerte.kind === 'card' ? alerte.lamps.map(({ name, room }) => room ? `${name} (${room})` : name).join(', ') : '';
    }

    ask(alerte: Alerte) {
        this.action.clear();
        this.confirming.set(keyOf(alerte));
    }

    forget(alerte: Alerte) {
        this.action.run(this.alerteService.forget(alerte), () => {
            this.confirming.set('');
            this.action.done.set(alerte.kind === 'card' ? `${nameOf(alerte)} oubliée.` : `« ${alerte.room} » est oublié.`);
            this.alerteService.reload();
        });
    }
}
