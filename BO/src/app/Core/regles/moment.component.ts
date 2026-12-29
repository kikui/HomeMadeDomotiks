import { Component, computed, input, output } from '@angular/core';
import { Soleil } from '../../Models/soleil.model';
import { offsetText, parseSun, SUN_EVENTS, SunEvent, todayTime, writeSun } from './moments';

const OFFSETS = [-120, -90, -60, -45, -30, -15, 0, 15, 30, 45, 60, 90, 120];

// Choisir un moment du jour : une heure fixe, ou le lever ou le coucher du soleil, avant ou après.
@Component({
    selector: 'app-moment',
    templateUrl: './moment.component.html',
    styleUrls: ['../ambiances/ambiances.component.scss', './regles.component.scss', './moment.component.scss']
})
export class MomentComponent {

    // « À », « De »… : écrit au-dessus, et le nom du champ de l'heure.
    readonly label = input.required<string>();
    // « HH:MM », « sunset+15 », ou vide tant que l'heure n'est pas complète.
    readonly time = input.required<string>();
    // L'heure proposée en revenant du soleil à une heure fixe.
    readonly fixed = input.required<string>();
    readonly soleil = input.required<Soleil | null>();
    readonly changed = output<string>();

    readonly events = SUN_EVENTS;
    readonly sun = computed(() => parseSun(this.time()));
    readonly today = computed(() => todayTime(this.time(), this.soleil()));
    readonly canFollowSun = computed(() => !!this.soleil()?.sunset);
    readonly offsets = computed(() => {
        const current = this.sun()?.offset ?? 0;
        return (OFFSETS.includes(current) ? OFFSETS : [...OFFSETS, current].sort((a, b) => a - b))
            .map(offset => ({ offset, name: offsetText(offset) || "À l'instant même" }));
    });

    choose(kind: string) {
        this.changed.emit(kind ? writeSun(kind as SunEvent, this.sun()?.offset ?? 0) : this.fixed());
    }

    shift(offset: number) {
        this.changed.emit(writeSun(this.sun()!.event, offset));
    }
}
