import { DatePipe, DOCUMENT } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { catchError, EMPTY, exhaustMap, fromEvent, merge, startWith, Subject, switchMap, timeout, timer } from 'rxjs';
import { Journal } from '../../Models/journal.model';
import { JournalService } from '../../Services/journal.service';
import { VoixService } from '../../Services/voix.service';
import { TIMEOUT_MS } from '../action';
import { groupByDay } from './jours';

const REFRESH_MS = 5000;
// Lignes de plus à chaque « Voir plus ».
const STEP = 100;

@Component({
    selector: 'app-journal',
    imports: [DatePipe, MatButtonModule],
    templateUrl: './journal.component.html',
    styleUrl: './journal.component.scss'
})
export class JournalComponent {

    private journalService = inject(JournalService);
    private document = inject(DOCUMENT);

    private readonly refresh = new Subject<void>();
    private limit = STEP;

    readonly journal = signal<Journal | null>(null);
    readonly days = computed(() => groupByDay(this.journal()?.events ?? []));
    readonly onlyFailed = signal(false);
    readonly failed = signal(false);

    constructor() {
        // Relu sans arrêt, sauf page cachée. Un autre choix abandonne la lecture en cours : elle répondrait à l'ancien.
        merge(fromEvent(this.document, 'visibilitychange'), this.refresh, inject(VoixService).ordered).pipe(
            startWith(null),
            switchMap(() => this.document.hidden ? EMPTY : timer(0, REFRESH_MS).pipe(
                exhaustMap(() => this.journalService.get(this.limit, this.onlyFailed()).pipe(
                    timeout(TIMEOUT_MS),
                    catchError(() => {
                        this.failed.set(true);
                        return EMPTY;
                    })
                ))
            )),
            takeUntilDestroyed()
        ).subscribe(journal => {
            this.journal.set(journal);
            this.failed.set(false);
        });
    }

    show(onlyFailed: boolean) {
        if (onlyFailed === this.onlyFailed()) return;
        this.onlyFailed.set(onlyFailed);
        this.limit = STEP;
        // Les lignes affichées répondent à l'autre choix.
        this.journal.set(null);
        this.refresh.next();
    }

    showMore() {
        this.limit += STEP;
        this.refresh.next();
    }
}
