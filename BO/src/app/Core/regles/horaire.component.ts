import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Ambiance } from '../../Models/ambiance.model';
import { Horaire } from '../../Models/horaire.model';
import { Soleil } from '../../Models/soleil.model';
import { HoraireService } from '../../Services/horaire.service';
import { Action } from '../action';
import { DAYS, horaireTitle } from './horaires';
import { MomentComponent } from './moment.component';

type Draft = Omit<Horaire, 'id' | 'last'>;

const DEFAULT_TIME = '23:00';

// Le formulaire d'un horaire, que la page Règles montre à la place de ses listes.
@Component({
    selector: 'app-horaire',
    imports: [MatButtonModule, MomentComponent],
    templateUrl: './horaire.component.html',
    styleUrls: ['../ambiances/ambiances.component.scss', './regles.component.scss']
})
export class HoraireComponent {

    private horaireService = inject(HoraireService);

    // null : un nouvel horaire.
    readonly horaire = input.required<Horaire | null>();
    readonly ambiances = input.required<Ambiance[]>();
    readonly soleil = input.required<Soleil | null>();
    readonly action = input.required<Action>();
    // Enregistré ou supprimé : la phrase à montrer.
    readonly saved = output<string>();
    readonly closed = output();

    readonly defaultTime = DEFAULT_TIME;
    readonly days = DAYS;
    readonly confirmingRemoval = signal(false);
    // Ne dépend que de l'horaire ouvert : la page se relit pendant la saisie sans la défaire.
    readonly draft = linkedSignal<Horaire | null, Draft>({
        source: this.horaire,
        computation: horaire => horaire
            ? { ambiance: horaire.ambiance, time: horaire.time, days: horaire.days, isEnabled: horaire.isEnabled }
            : { ambiance: '', time: DEFAULT_TIME, days: DAYS.map(({ day }) => day), isEnabled: true }
    });
    // L'ambiance choisie ; à défaut (rien de choisi, ou supprimée entre-temps), la première.
    readonly ambiance = computed(() => {
        const chosen = this.draft().ambiance;
        return this.ambiances().some(({ id }) => id === chosen) ? chosen : this.ambiances().at(0)?.id ?? '';
    });
    readonly canSave = computed(() => !!this.ambiance() && !!this.draft().time && this.draft().days.length > 0 && !this.action().busy());

    change(changes: Partial<Draft>) {
        this.draft.update(draft => ({ ...draft, ...changes }));
    }

    setDay(day: number, isChosen: boolean) {
        const others = this.draft().days.filter(d => d !== day);
        this.change({ days: isChosen ? [...others, day].sort() : others });
    }

    save() {
        if (!this.canSave()) return;
        const draft = { ...this.draft(), ambiance: this.ambiance() };
        this.action().run(this.horaireService.save(this.horaire()?.id ?? null, draft),
            saved => this.saved.emit(`« ${horaireTitle(saved, this.ambiances())} » est enregistré.`));
    }

    remove() {
        const horaire = this.horaire();
        if (horaire) this.action().run(this.horaireService.remove(horaire.id), () => this.saved.emit('Horaire supprimé.'));
    }
}
