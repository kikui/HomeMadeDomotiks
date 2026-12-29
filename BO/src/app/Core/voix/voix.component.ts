import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { catchError, EMPTY, startWith, Subject, switchMap, timeout } from 'rxjs';
import { Voix } from '../../Models/voix.model';
import { VOIX_TIMEOUT_MS, VoixService } from '../../Services/voix.service';
import { Action, TIMEOUT_MS } from '../action';
import { MicroComponent } from './micro.component';

// Apprendre sa voix à la maison, ou l'effacer.
@Component({
    selector: 'app-voix',
    imports: [MatButtonModule, MicroComponent, RouterLink],
    templateUrl: './voix.component.html',
    styleUrl: './voix.component.scss'
})
export class VoixComponent {

    private voixService = inject(VoixService);
    private readonly refresh = new Subject<void>();
    private action = new Action(inject(DestroyRef), () => { });

    readonly voix = signal<Voix | null>(null);
    readonly failed = signal(false);
    readonly error = this.action.error;
    readonly busy = this.action.busy;
    readonly confirmingRemoval = signal(false);
    readonly isLearned = computed(() => {
        const voix = this.voix();
        return !!voix && voix.learned >= voix.phrases.length;
    });

    constructor() {
        this.refresh.pipe(
            startWith(null),
            switchMap(() => this.voixService.get().pipe(
                timeout(TIMEOUT_MS),
                catchError(() => {
                    this.failed.set(true);
                    return EMPTY;
                })
            )),
            takeUntilDestroyed()
        ).subscribe(voix => {
            this.voix.set(voix);
            this.failed.set(false);
        });
    }

    retry() {
        this.refresh.next();
    }

    clear() {
        this.action.clear();
        this.confirmingRemoval.set(false);
    }

    learn(wav: Blob) {
        this.action.run(this.voixService.learn(wav), voix => this.voix.set(voix), VOIX_TIMEOUT_MS);
    }

    forget() {
        this.action.run(this.voixService.forget(), () => {
            this.confirmingRemoval.set(false);
            this.refresh.next();
        });
    }
}
