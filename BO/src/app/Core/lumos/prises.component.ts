import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { timeout } from 'rxjs';
import { Minuterie, MinuterieRequest } from '../../Models/minuterie.model';
import { Prise } from '../../Models/prise.model';
import { PriseService } from '../../Services/prise.service';
import { TIMEOUT_MS } from '../action';
import { MinuterieComponent } from './minuterie.component';
import { whyText } from './pourquoi';

const keyOf = ({ card, id }: { card: string, id: string }) => `${card}/${id}`;

// Les prises commandées, sous les lampes de la page Lumos : « Tout allumer » ne les touche pas.
@Component({
    selector: 'app-prises',
    imports: [MinuterieComponent],
    templateUrl: './prises.component.html',
    styleUrls: ['./lumos.component.scss', './prises.component.scss']
})
export class PrisesComponent {

    private priseService = inject(PriseService);
    private destroyRef = inject(DestroyRef);

    readonly prises = input.required<Prise[]>();
    // Toutes celles de la maison, lampes et pièces comprises.
    readonly timers = input.required<Minuterie[]>();
    // L'API ne répond pas : dernier état connu.
    readonly failed = input.required<boolean>();
    // L'ordre est parti, ou a été refusé : la page est à relire. updated : la prise rendue par l'API.
    readonly ordered = output<Prise | null>();
    // Une minuterie à demander (à l'arrêt, elle allume aussi la prise), ou à annuler (son id) : la page s'en charge, comme pour les lampes.
    readonly timed = output<MinuterieRequest>();
    readonly cancelled = output<string>();

    readonly error = signal('');
    // Un ordre vient de partir : prise → état demandé.
    private readonly sending = signal<ReadonlyMap<string, boolean>>(new Map());

    target(prise: Prise): boolean {
        return this.sending().get(keyOf(prise)) ?? prise.wanted?.isActive ?? prise.isActive;
    }

    status(prise: Prise): string {
        const target = this.target(prise);
        const state = target !== prise.isActive ? (target ? 'Démarrage…' : 'Arrêt…') : target ? 'En marche' : "À l'arrêt";
        return state + (prise.room ? ` (${prise.room})` : '') + (prise.isOnline ? '' : ', hors ligne');
    }

    // Rien pendant l'arrêt : la raison d'avant ne vaut plus.
    why(prise: Prise): string {
        return prise.running && this.target(prise) ? whyText(prise.running) : '';
    }

    canOrder(prise: Prise): boolean {
        return prise.isOnline && !this.failed();
    }

    timerOf(prise: Prise): Minuterie | undefined {
        return this.timers().find(({ plug }) => !!plug && keyOf(plug) === keyOf(prise));
    }

    startTimer(prise: Prise, minutes: number) {
        const { card, id } = prise;
        // Un ordre vient de partir par l'interrupteur : lui d'abord.
        if (this.sending().has(keyOf(prise))) return;
        this.timed.emit({ lamp: null, room: null, plug: { card, id }, minutes, ...(!this.target(prise) && { turnsOn: true }) });
    }

    toggle(prise: Prise) {
        const key = keyOf(prise);
        // Un double appui ne compte que pour un.
        if (!this.canOrder(prise) || this.sending().has(key)) return;
        const isActive = !this.target(prise);
        this.sending.update(all => new Map(all).set(key, isActive));
        this.error.set('');
        const settle = (updated: Prise | null) => {
            this.sending.update(all => new Map([...all].filter(([k]) => k !== key)));
            this.ordered.emit(updated);
        };
        this.priseService.order(prise, isActive).pipe(timeout(TIMEOUT_MS), takeUntilDestroyed(this.destroyRef)).subscribe({
            next: settle,
            error: (err: HttpErrorResponse) => {
                this.error.set(err.status === 409
                    ? `${prise.name} : la carte est hors ligne, l'ordre n'est pas passé.`
                    : `${prise.name} : l'ordre n'est pas passé, réessayez.`);
                settle(null);
            }
        });
    }
}
