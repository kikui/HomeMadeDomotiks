import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Reveil, ReveilSettings } from '../../Models/reveil.model';
import { ReveilService } from '../../Services/reveil.service';
import { Action } from '../action';
import { DAYS } from './horaires';
import { startOf } from './reveils';

// Le formulaire : lamp est un « carte/id », vide tant qu'aucune n'est choisie.
type Draft = Omit<ReveilSettings, 'lamp'> & { lamp: string };

const DURATIONS = [5, 10, 15, 20, 30, 45, 60];
const DEFAULTS: Draft = { lamp: '', brightness: 80, minutes: 30, time: '07:00', days: [1, 2, 3, 4, 5], isEnabled: true };

// Le formulaire d'un réveil en lumière, que la page Règles montre à la place de ses listes.
@Component({
    selector: 'app-reveil',
    imports: [MatButtonModule],
    templateUrl: './reveil.component.html',
    styleUrls: ['../ambiances/ambiances.component.scss', './regles.component.scss']
})
export class ReveilComponent {

    private reveilService = inject(ReveilService);

    // null : un nouveau réveil.
    readonly reveil = input.required<Reveil | null>();
    // Les lampes à intensité réglable, avec celle du réveil ouvert même débranchée.
    readonly lamps = input.required<{ key: string; name: string }[]>();
    readonly action = input.required<Action>();
    // Enregistré ou supprimé : la phrase à montrer.
    readonly saved = output<string>();
    readonly closed = output();

    readonly days = DAYS;
    readonly confirmingRemoval = signal(false);
    // Ne dépend que du réveil ouvert : la page se relit pendant la saisie sans la défaire.
    readonly draft = linkedSignal<Reveil | null, Draft>({
        source: this.reveil,
        computation: reveil => {
            if (!reveil) return DEFAULTS;
            const { lamp, brightness, minutes, time, days, isEnabled } = reveil;
            return { lamp: `${lamp.card}/${lamp.id}`, brightness, minutes, time, days, isEnabled };
        }
    });
    readonly lamp = computed(() => this.draft().lamp || this.lamps().at(0)?.key || '');
    readonly durations = computed(() => {
        const { minutes } = this.draft();
        return DURATIONS.includes(minutes) ? DURATIONS : [...DURATIONS, minutes].sort((a, b) => a - b);
    });
    readonly start = computed(() => this.draft().time && startOf(this.draft()));
    readonly canSave = computed(() => !!this.lamp() && !!this.draft().time && this.draft().days.length > 0 && !this.action().busy());

    change(changes: Partial<Draft>) {
        this.draft.update(draft => ({ ...draft, ...changes }));
    }

    setDay(day: number, isChosen: boolean) {
        const others = this.draft().days.filter(d => d !== day);
        this.change({ days: isChosen ? [...others, day].sort() : others });
    }

    save() {
        if (!this.canSave()) return;
        const key = this.lamp();
        const [card, id] = key.split('/');
        const name = this.lamps().find(lamp => lamp.key === key)?.name ?? id;
        this.action().run(this.reveilService.save(this.reveil()?.id ?? null, { ...this.draft(), lamp: { card, id } }),
            ({ time }) => this.saved.emit(`« ${name} à ${time} » est enregistré.`));
    }

    remove() {
        const reveil = this.reveil();
        if (reveil) this.action().run(this.reveilService.remove(reveil.id), () => this.saved.emit('Réveil supprimé.'));
    }
}
