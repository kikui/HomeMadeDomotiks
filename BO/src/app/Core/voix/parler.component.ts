import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, EMPTY, timeout } from 'rxjs';
import { Voix } from '../../Models/voix.model';
import { VOIX_TIMEOUT_MS, VoixService } from '../../Services/voix.service';
import { Action, TIMEOUT_MS } from '../action';
import { MicroComponent } from './micro.component';

// Commander à la voix, dans une autre page. Ne montre rien tant que le serveur n'a pas la commande vocale.
@Component({
    selector: 'app-parler',
    imports: [MicroComponent, RouterLink],
    template: `
        @if (voix(); as voix) {
            @if (voix.isInstalled) {
                <div class="line">
                    @if (voix.voices > 0) {
                        <app-micro label="Parler" [busy]="busy()" (begin)="clear()" (said)="order($event)" />
                    }
                    <a routerLink="/voix">{{ voix.learned < voix.phrases.length ? 'Apprendre ma voix' : 'Ma voix' }}</a>
                </div>
                <p class="done" role="status">{{ done() }}</p>
                @if (error(); as message) {
                    <p class="error" role="alert">{{ message }}</p>
                }
            }
        }
    `,
    styleUrl: './parler.component.scss'
})
export class ParlerComponent {

    private voixService = inject(VoixService);
    private action = new Action(inject(DestroyRef), () => { });

    readonly voix = signal<Voix | null>(null);
    readonly done = this.action.done;
    readonly error = this.action.error;
    readonly busy = this.action.busy;

    constructor() {
        // En panne : la page qui l'accueille le dit déjà.
        this.voixService.get().pipe(timeout(TIMEOUT_MS), catchError(() => EMPTY), takeUntilDestroyed())
            .subscribe(voix => this.voix.set(voix));
    }

    clear() {
        this.action.clear();
    }

    order(wav: Blob) {
        this.action.run(this.voixService.order(wav), ({ text, person, done, missed }) => {
            this.done.set(`${person} : « ${text} ». ${done}`);
            if (missed.length > 0) this.error.set(`Sans réponse : ${missed.map(({ card, id }) => `${id} (carte ${card})`).join(', ')}.`);
        }, VOIX_TIMEOUT_MS);
    }
}
