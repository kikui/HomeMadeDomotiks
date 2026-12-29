import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
    catchError, defer, EMPTY, exhaustMap, finalize, fromEvent, merge, startWith, Subject, switchMap, timeout, timer
} from 'rxjs';
import { Lumos } from '../../Models/lumos.model';
import { LumosService } from '../../Services/lumos.service';

// Le rythme des cartes : un ordre se voit confirmé en une à deux secondes.
const REFRESH_MS = 1000;
// Sur un téléphone qui change de réseau, un appel peut rester sans réponse ni erreur.
const TIMEOUT_MS = 5000;

const keyOf = ({ card, id }: Lumos) => `${card}/${id}`;

@Component({
    selector: 'app-lumos',
    templateUrl: './lumos.component.html',
    styleUrl: './lumos.component.scss'
})
export class LumosComponent {

    private lumosService = inject(LumosService);
    private document = inject(DOCUMENT);
    private destroyRef = inject(DestroyRef);

    private readonly lamps = signal<Lumos[] | null>(null);
    // Ordres partis, sans réponse de l'API pour l'instant : lampe → état demandé.
    private readonly sending = signal<ReadonlyMap<string, boolean>>(new Map());
    private readonly restart = new Subject<void>();

    readonly failed = signal(false);
    readonly orderError = signal('');
    readonly cards = computed(() => {
        const all = this.lamps();
        return all && [...new Set(all.map(lamp => lamp.card))].map(id => {
            const lamps = all.filter(lamp => lamp.card === id);
            return { id, lamps, isOnline: lamps[0].isOnline };
        });
    });

    constructor() {
        // Relit les lampes chaque seconde, sauf quand la page est cachée (téléphone verrouillé, autre onglet).
        // switchMap : après un ordre, une lecture partie avant lui est abandonnée, elle montrerait l'ancien état.
        merge(fromEvent(this.document, 'visibilitychange'), this.restart).pipe(
            startWith(null),
            switchMap(() => this.document.hidden ? EMPTY : timer(0, REFRESH_MS).pipe(
                exhaustMap(() => this.lumosService.getAll().pipe(
                    timeout(TIMEOUT_MS),
                    catchError(() => {
                        this.failed.set(true);
                        return EMPTY;
                    })
                ))
            )),
            takeUntilDestroyed()
        ).subscribe(lamps => {
            this.lamps.set(lamps);
            this.failed.set(false);
        });
    }

    // L'état à montrer : le dernier demandé, sinon le réel.
    target(lamp: Lumos): boolean {
        return this.sending().get(keyOf(lamp)) ?? lamp.wanted ?? lamp.isActive;
    }

    status(lamp: Lumos): string {
        const target = this.target(lamp);
        if (target !== lamp.isActive) return target ? 'Allumage…' : 'Extinction…';
        return target ? 'Allumée' : 'Éteinte';
    }

    canOrder(lamp: Lumos): boolean {
        return lamp.isOnline && !this.failed();
    }

    toggle(lamp: Lumos) {
        const key = keyOf(lamp);
        if (!this.canOrder(lamp) || this.sending().has(key)) return;

        const isActive = !this.target(lamp);
        this.orderError.set('');
        defer(() => {
            this.sending.update(sending => new Map(sending).set(key, isActive));
            return this.lumosService.order(lamp, isActive);
        }).pipe(
            timeout(TIMEOUT_MS),
            finalize(() => {
                this.sending.update(sending => new Map([...sending].filter(([k]) => k !== key)));
                this.restart.next();
            }),
            takeUntilDestroyed(this.destroyRef)
        ).subscribe({
            next: updated => this.lamps.update(lamps => lamps && lamps.map(l => keyOf(l) === key ? updated : l)),
            error: (err: HttpErrorResponse) => this.orderError.set(err.status === 409
                ? `${lamp.name} : la carte est hors ligne, l'ordre n'est pas passé.`
                : `${lamp.name} : l'ordre n'est pas passé, réessayez.`)
        });
    }
}
