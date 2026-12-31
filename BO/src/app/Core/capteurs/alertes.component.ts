import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Alerte, AlerteCapteur, AlerteCarte, AlertePassage } from '../../Models/alerte.model';
import { AlerteService } from '../../Services/alerte.service';
import { Action } from '../action';
import { formatSince } from './mesures';

// Un nom ne se coupe pas entre deux guillemets.
export const nameOf = (alerte: Alerte) => alerte.kind === 'plug' && alerte.room ? `${alerte.name} (${alerte.room})` : 'name' in alerte ? alerte.name : alerte.room ?? `Carte «\u00a0${alerte.card}\u00a0»`;
const keyOf = ({ card, id, kind }: Alerte) => `${card}/${id}/${kind}`;

// Ce qui sort de l'ordinaire dans la maison : les cartes de lampes et les prises oubliées en haut de la page Lumos, le robot et la serrure en haut
// de la leur, le reste en haut de la page Capteurs.
@Component({
    selector: 'app-alertes',
    imports: [MatButtonModule],
    templateUrl: './alertes.component.html',
    styleUrl: './alertes.component.scss'
})
export class AlertesComponent {

    private alerteService = inject(AlerteService);
    readonly action = new Action(inject(DestroyRef), () => this.alerteService.reload());

    readonly about = input.required<'lumos' | 'sensors' | 'robot' | 'door'>();
    readonly alertes = computed((): Alerte[] => this.alerteService[this.about()]());
    readonly keyOf = keyOf;
    readonly nameOf = nameOf;
    // Le capteur ou la carte qu'on s'apprête à oublier.
    readonly confirming = signal('');

    text(alerte: Alerte): string {
        const { label, detail, since } = alerte;
        if (alerte.kind === 'presence' && alerte.until) return `${nameOf(alerte)} : ${label}, vu la dernière fois il y a ${formatSince(Date.now() - Date.parse(alerte.until))}.`;
        // Un nombre et son unité ne se séparent pas en fin de ligne.
        const measured = detail ? ` (${detail.replace(/ (?=[%°])/g, '\u00a0')})` : '';
        const atLeast = alerte.kind === 'plug' && alerte.isAtLeast ? 'au moins ' : '';
        return `${nameOf(alerte)} : ${label}${measured}, depuis ${atLeast}${formatSince(Date.now() - Date.parse(since))}.`;
    }

    // « Plafonnier (Salon), Applique »
    lamps(alerte: Alerte): string {
        return alerte.kind === 'card' ? alerte.lamps.map(({ name, room }) => room ? `${name} (${room})` : name).join(', ') : '';
    }

    dismiss(alerte: AlertePassage) {
        this.action.run(this.alerteService.dismiss(alerte), () => {
            this.action.done.set('Noté. Une autre visite préviendra encore.');
            this.alerteService.reload();
        });
    }

    ask(alerte: Alerte) {
        this.action.clear();
        this.confirming.set(keyOf(alerte));
    }

    forget(alerte: AlerteCapteur | AlerteCarte) {
        this.action.run(this.alerteService.forget(alerte), () => {
            this.confirming.set('');
            this.action.done.set(alerte.kind === 'card' ? `${nameOf(alerte)} oubliée.` : `« ${alerte.room} » est oublié.`);
            this.alerteService.reload();
        });
    }
}
