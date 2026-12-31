import { DOCUMENT } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { catchError, combineLatest, EMPTY, exhaustMap, fromEvent, map, Observable, startWith, switchMap, timeout, timer } from 'rxjs';
import { Capteur, MeasureName, Period, RoomHistory } from '../../Models/capteur.model';
import { CapteurService } from '../../Services/capteur.service';
import { AlerteService } from '../../Services/alerte.service';
import { ParoleService } from '../../Services/parole.service';
import { AlertesComponent } from './alertes.component';
import { CourbeComponent } from './courbe.component';
import { openAt } from './fenetres';
import { runningAt } from './marches';
import { formatMeasure, formatSince, formatTime, LABELS } from './mesures';
import { SeuilsComponent } from './seuils.component';

const REFRESH_MS = 5000;
// L'historique avance d'un point toutes les 5 minutes.
const HISTORY_REFRESH_MS = 60_000;
const TIMEOUT_MS = 5000;
const NAMES: MeasureName[] = ['temperature', 'humidity', 'presence'];

const keyOf = ({ card, id }: { card: string; id: string }) => `${card}/${id}`;

@Component({
    selector: 'app-capteurs',
    imports: [AlertesComponent, CourbeComponent, SeuilsComponent],
    templateUrl: './capteurs.component.html',
    styleUrl: './capteurs.component.scss'
})
export class CapteursComponent {

    private capteurService = inject(CapteurService);
    private alerteService = inject(AlerteService);
    private document = inject(DOCUMENT);
    readonly parole = inject(ParoleService);

    readonly capteurs = signal<Capteur[] | null>(null);
    readonly failed = signal(false);
    readonly historyFailed = signal(false);
    readonly period = signal<Period>('day');
    readonly cursor = signal<number | null>(null);
    readonly tableOpen = signal(false);

    readonly periods: { id: Period; label: string }[] = [{ id: 'day', label: '24 heures' }, { id: 'week', label: '7 jours' }];
    readonly labels = LABELS;
    readonly formatMeasure = formatMeasure;
    readonly keyOf = keyOf;

    private readonly chosen = signal('');
    // La pièce choisie, sinon la première.
    readonly selected = computed(() => {
        const all = this.capteurs() ?? [];
        return all.find(capteur => keyOf(capteur) === this.chosen()) ?? all.at(0) ?? null;
    });

    // Ce que montre l'historique : un texte, pour ne le relire que si la pièce ou la période change vraiment.
    private readonly wanted = computed(() => {
        const selected = this.selected();
        return selected ? `${keyOf(selected)}?${this.period()}` : '';
    });
    private readonly loaded = signal<{ of: string; history: RoomHistory } | null>(null);
    readonly history = computed(() => {
        const loaded = this.loaded();
        return loaded?.of === this.wanted() ? loaded.history : null;
    });

    readonly seuils = computed(() => {
        const selected = this.selected();
        return selected && this.alerteService.seuilsOf(selected);
    });

    // Les prises qui ont tourné, une colonne chacune.
    readonly ran = computed(() => this.history()?.plugs.filter(({ runs }) => runs.length > 0) ?? []);

    // Une fenêtre a semblé ouverte sur la période : une colonne de plus.
    readonly hasDrops = computed(() => (this.history()?.drops.length ?? 0) > 0);

    readonly rows = computed(() => {
        const history = this.history();
        if (!history || !this.tableOpen()) return [];
        const withDay = this.period() === 'week';
        return history.points.map(point => ({
            time: formatTime(new Date(point.at), withDay), point, running: runningAt(this.ran(), point.at, history.stepMinutes),
            isOpen: openAt(history.drops, point.at, history.stepMinutes)
        })).reverse();
    });

    constructor() {
        const visible = fromEvent(this.document, 'visibilitychange').pipe(startWith(null), map(() => !this.document.hidden));

        visible.pipe(
            switchMap(isVisible => isVisible ? this.every(REFRESH_MS, () => this.capteurService.getAll(), this.failed) : EMPTY),
            takeUntilDestroyed()
        ).subscribe(capteurs => this.capteurs.set(capteurs));

        combineLatest([toObservable(this.wanted), visible]).pipe(
            switchMap(([wanted, isVisible]) => {
                if (!wanted || !isVisible) return EMPTY;
                const [sensor, period] = wanted.split('?');
                return this.every(HISTORY_REFRESH_MS, () => this.capteurService.getHistory(sensor, period as Period), this.historyFailed)
                    .pipe(map(history => ({ of: wanted, history })));
            }),
            takeUntilDestroyed()
        ).subscribe(loaded => {
            // Les points ont glissé : le repère ne désignerait plus la même heure.
            this.cursor.set(null);
            this.loaded.set(loaded);
        });
    }

    // Relit sans arrêt ; une panne se note dans `failed` et n'arrête rien.
    private every<T>(ms: number, read: () => Observable<T>, failed: { set(value: boolean): void }): Observable<T> {
        return timer(0, ms).pipe(exhaustMap(() => read().pipe(
            timeout(TIMEOUT_MS),
            map(result => {
                failed.set(false);
                return result;
            }),
            catchError(() => {
                failed.set(true);
                return EMPTY;
            })
        )));
    }

    select(capteur: Capteur) {
        this.chosen.set(keyOf(capteur));
        this.reset();
    }

    setPeriod(period: Period) {
        this.period.set(period);
        this.reset();
    }

    private reset() {
        this.cursor.set(null);
        this.historyFailed.set(false);
    }

    // « trop humide » ; « capteur muet » se lit déjà dans la case d'une carte hors ligne.
    warnings({ card, id, isOnline }: Capteur): string[] {
        return this.alerteService.sensors()
            .filter(alerte => alerte.card === card && alerte.id === id && (isOnline || alerte.kind !== 'silent')).map(({ label }) => label);
    }

    names({ measures }: Capteur): MeasureName[] {
        return NAMES.filter(name => measures[name] !== undefined);
    }

    presence({ measures, presenceAt }: Capteur): string {
        if (measures.presence === null) return 'Présence : le capteur ne répond pas';
        if (measures.presence) return 'Quelqu\'un';
        return presenceAt ? `Personne depuis ${formatSince(Date.now() - Date.parse(presenceAt))}` : 'Personne';
    }
}
