import { Component, computed, input, model } from '@angular/core';
import { DropTime, History, MeasureName, PlugRuns } from '../../Models/capteur.model';
import { Seuils } from '../../Models/alerte.model';
import { openAt, openings, openingsText } from './fenetres';
import { boundText, dropBound, isOver, LIMITS } from './limites';
import { moments, momentsText, runningAt } from './marches';
import { extremeText, formatMeasure, formatTime, gapsText, LABELS, overruns, overrunsText, places, runs, timeTicks, valueTicks } from './mesures';

// L'historique d'une seule mesure : une courbe, ou une frise pour la présence.
@Component({
    selector: 'app-courbe',
    templateUrl: './courbe.component.html',
    styleUrl: './courbe.component.scss'
})
export class CourbeComponent {

    readonly history = input.required<History>();
    readonly measure = input.required<MeasureName>();
    // Les seuils réglés pour la pièce ; null : pas encore lus.
    readonly seuils = input<Seuils | null>(null);
    // Les prises de la pièce, pour voir si elles font baisser la mesure.
    readonly prises = input<PlugRuns[]>([]);
    // Les moments où une fenêtre de la pièce a semblé ouverte : la température seule les montre.
    readonly fenetres = input<DropTime[]>([]);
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

    // Les seuils de cette mesure, avec les moments où elle les a dépassés.
    readonly limits = computed(() => {
        const seuils = this.seuils();
        const values = this.values();
        const [min, max] = [Math.min(...values), Math.max(...values)];
        return LIMITS.filter(limit => limit.measure === this.measure()).flatMap(limit => {
            const value = seuils?.[limit.name] ?? null;
            if (value === null) return [];
            const over = overruns(this.history(), limit.measure, value, one => isOver(limit, one, value));
            return [{
                limit, value, over, label: limit.label, bound: boundText(limit, seuils!),
                isShown: values.length > 0 && (over.length > 0 || (value >= min - limit.reach && value <= max + limit.reach)),
                text: values.length > 0 ? overrunsText(over, this.history(), this.isWeek()) : ''
            }];
        });
    });
    readonly shownLimits = computed(() => this.limits().filter(({ isShown }) => isShown));

    // Les fenêtres peut-être ouvertes, telles que la maison les a annoncées : rien à en dire si l'alerte est coupée et qu'il n'y en a eu aucune, ni sans mesure.
    readonly opened = computed(() => {
        if (this.measure() !== 'temperature') return null;
        const maxDrop = this.seuils()?.maxDrop ?? null;
        const moments = openings(this.fenetres(), this.history());
        if (moments.length === 0 && (maxDrop === null || this.values().length === 0)) return null;
        return { moments, bound: maxDrop === null ? '' : dropBound(maxDrop), text: openingsText(this.fenetres(), this.history(), this.isWeek()) };
    });

    readonly ticks = computed(() => this.isPresence() || this.values().length === 0
        ? [] : valueTicks([...this.values(), ...this.shownLimits().map(({ value }) => value)], this.measure() === 'temperature' ? 3 : 15));

    // Chaque prise de la pièce et les moments où elle a tourné ; la présence n'en dépend pas.
    readonly plugs = computed(() => this.isPresence() ? [] : this.prises().map(prise => {
        const all = moments(prise, this.history());
        return { key: `${prise.card}/${prise.id}`, name: prise.name, moments: all, text: momentsText(all, this.history(), this.measure(), this.isWeek()) };
    }));
    // Une bande sous la courbe pour celles qui ont tourné, sur le même axe du temps.
    readonly lanes = computed(() => this.plugs().filter(plug => plug.moments.length > 0));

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

    // La courbe au-delà des seuils, à redessiner par-dessus.
    readonly overLine = computed(() => this.limits().flatMap(({ over }) => over)
        .map(({ line }) => 'M' + line.map(({ x, value }) => `${x.toFixed(2)} ${this.y(value).toFixed(2)}`).join('L') + 'h0.01')
        .join(''));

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

    // Le plus bas, le plus haut et les trous de mesure ; rien à en dire sans aucune mesure.
    readonly facts = computed(() => {
        const history = this.history();
        const name = this.measure();
        if (!history.points.some(point => point[name] !== null && point[name] !== undefined)) return [];
        const extremes = history.extremes[name];
        const { min, max } = extremes;
        const facts = [];
        if (min && max) {
            facts.push({ label: 'Le plus bas', text: extremeText(name, min, this.isWeek()), isGap: false },
                { label: 'Le plus haut', text: extremeText(name, max, this.isWeek()), isGap: false });
        }
        facts.push({ label: 'Sans mesure', text: gapsText(extremes, history, this.isWeek()), isGap: extremes.gaps.length > 0 });
        return facts;
    });

    readonly summary = computed(() => {
        if (this.isPresence()) return this.bands().some(band => band.busy) ? 'En vert : quelqu\'un' : 'Personne sur la période';
        const { min, max } = this.history().extremes[this.measure()];
        if (!min || !max) return 'Aucune mesure';
        const text = (value: number) => formatMeasure(this.measure(), { [this.measure()]: value });
        const range = `de ${text(min.value)} à ${text(max.value)}`;
        // La courbe d'une semaine monte moins haut que ce qui est écrit : le dire.
        return this.isWeek() ? `${range} (courbe : moyennes de ${this.history().stepMinutes}\u00a0min)` : range;
    });

    readonly mark = computed(() => {
        const index = this.cursor();
        const place = index === null ? undefined : this.places()[index];
        if (!place) return null;
        const point = this.history().points[place.index];
        const value = point[this.measure()];
        const over = typeof value === 'number' ? this.limits().find(one => isOver(one.limit, value, one.value)) : undefined;
        const running = this.isPresence() ? [] : runningAt(this.prises(), point.at, this.history().stepMinutes);
        const isOpen = this.opened() !== null && openAt(this.fenetres(), point.at, this.history().stepMinutes);
        return {
            x: place.x,
            isOver: over !== undefined,
            y: typeof value === 'number' ? this.y(value) : null,
            text: `${formatMeasure(this.measure(), point)} · ${formatTime(new Date(point.at), this.isWeek())}${over ? ` · ${over.label.toLowerCase()}` : ''}${isOpen ? ' · fenêtre peut-être ouverte' : ''}${running.map(({ name }) => ` · ${name} en marche`).join('')}`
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
