import { Component, computed, input, model } from '@angular/core';
import { History, MeasureName } from '../../Models/capteur.model';
import { formatMeasure, formatTime, LABELS, places, runs, timeTicks, valueTicks } from './mesures';

// L'historique d'une seule mesure : une courbe, ou une frise pour la présence.
@Component({
    selector: 'app-courbe',
    templateUrl: './courbe.component.html',
    styleUrl: './courbe.component.scss'
})
export class CourbeComponent {

    readonly history = input.required<History>();
    readonly measure = input.required<MeasureName>();
    // Le point montré du doigt, partagé entre les courbes d'une même pièce.
    readonly cursor = model<number | null>(null);

    readonly label = computed(() => LABELS[this.measure()]);
    readonly isPresence = computed(() => this.measure() === 'presence');
    private readonly places = computed(() => places(this.history()));
    private readonly isWeek = computed(() => this.history().stepMinutes > 5);
    readonly times = computed(() => timeTicks(Date.parse(this.history().from), Date.parse(this.history().to)));

    private readonly values = computed(() => this.history().points
        .map(point => point[this.measure()])
        .filter(value => typeof value === 'number'));

    readonly ticks = computed(() => this.isPresence() || this.values().length === 0
        ? [] : valueTicks(this.values(), this.measure() === 'temperature' ? 3 : 15));

    // Hauteur d'une valeur, en % depuis le haut.
    y(value: number): number {
        const ticks = this.ticks();
        const [min, max] = [ticks[0], ticks.at(-1)!];
        return (max - value) / (max - min) * 100;
    }

    readonly line = computed(() => {
        if (this.isPresence()) return '';
        const value = (index: number) => this.history().points[index][this.measure()];
        return runs(this.history(), index => typeof value(index) === 'number')
            // h0.01 : un point seul reste visible, grâce aux bouts arrondis du trait.
            .map(run => 'M' + run.map(({ index, x }) => `${x.toFixed(2)} ${this.y(value(index) as number).toFixed(2)}`).join('L') + 'h0.01')
            .join('');
    });

    // Les bandes de la frise : pièce relevée (vide ou non), et pièce occupée.
    readonly bands = computed(() => {
        if (!this.isPresence()) return [];
        const { points, from, to, stepMinutes } = this.history();
        const half = stepMinutes * 30_000 / (Date.parse(to) - Date.parse(from)) * 100;
        const bands = (busy: boolean) => runs(this.history(), index => busy ? points[index].presence === true : typeof points[index].presence === 'boolean')
            .map(run => {
                const start = Math.max(0, run[0].x - half);
                return { busy, start, width: Math.min(100, run.at(-1)!.x + half) - start };
            });
        return [...bands(false), ...bands(true)];
    });

    readonly summary = computed(() => {
        if (this.isPresence()) return this.bands().some(band => band.busy) ? 'En vert : quelqu\'un' : 'Personne sur la période';
        const values = this.values();
        if (values.length === 0) return 'Aucune mesure';
        const text = (value: number) => formatMeasure(this.measure(), { [this.measure()]: value });
        return `de ${text(Math.min(...values))} à ${text(Math.max(...values))}`;
    });

    readonly mark = computed(() => {
        const index = this.cursor();
        const place = index === null ? undefined : this.places()[index];
        if (!place) return null;
        const point = this.history().points[place.index];
        const value = point[this.measure()];
        return {
            x: place.x,
            y: typeof value === 'number' ? this.y(value) : null,
            text: `${formatMeasure(this.measure(), point)} · ${formatTime(new Date(point.at), this.isWeek())}`
        };
    });

    point(event: PointerEvent) {
        const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
        const x = (event.clientX - box.left) / box.width * 100;
        let nearest: { index: number; x: number } | null = null;
        for (const place of this.places()) {
            if (!nearest || Math.abs(place.x - x) < Math.abs(nearest.x - x)) nearest = place;
        }
        this.cursor.set(nearest?.index ?? null);
    }

    // Au doigt, la valeur reste affichée une fois le doigt levé.
    leave(event: PointerEvent) {
        if (event.pointerType === 'mouse') this.cursor.set(null);
    }
}
