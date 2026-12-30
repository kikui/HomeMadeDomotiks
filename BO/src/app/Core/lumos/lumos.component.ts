import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
    catchError, EMPTY, exhaustMap, fromEvent, merge, Observable, startWith, Subject, switchMap, timeout, timer
} from 'rxjs';
import { Lumos, LumosSettings } from '../../Models/lumos.model';
import { Minuterie, MinuterieTarget } from '../../Models/minuterie.model';
import { Prise } from '../../Models/prise.model';
import { LumosService } from '../../Services/lumos.service';
import { VoixService } from '../../Services/voix.service';
import { AlertesComponent } from '../capteurs/alertes.component';
import { LienVoixComponent } from '../voix/lien-voix.component';
import { MinuterieComponent } from './minuterie.component';
import { OubliComponent } from './oubli.component';
import { PrisesComponent } from './prises.component';

// Le rythme des cartes : un ordre se voit confirmé en une à deux secondes.
const REFRESH_MS = 1000;
// Sur un téléphone qui change de réseau, un appel peut rester sans réponse ni erreur.
const TIMEOUT_MS = 5000;
// Un curseur qu'on fait glisser change sans arrêt : au plus un ordre par lampe dans ce délai.
const ORDER_GAP_MS = 200;

const NO_ROOM = 'Sans pièce';

const keyOf = ({ card, id }: { card: string, id: string }) => `${card}/${id}`;

@Component({
    selector: 'app-lumos',
    imports: [AlertesComponent, LienVoixComponent, MinuterieComponent, OubliComponent, PrisesComponent],
    templateUrl: './lumos.component.html',
    styleUrl: './lumos.component.scss'
})
export class LumosComponent {

    private lumosService = inject(LumosService);
    private document = inject(DOCUMENT);
    private destroyRef = inject(DestroyRef);

    private readonly lamps = signal<Lumos[] | null>(null);
    private readonly timers = signal<Minuterie[]>([]);
    // Lampes dont un ordre vient de partir : lampe → réglages demandés, ceux qui attendent leur tour compris.
    private readonly sending = signal<ReadonlyMap<string, Partial<LumosSettings>>>(new Map());
    // Réglages changés trop tôt après un ordre, à envoyer ensuite.
    private readonly queued = new Map<string, Partial<LumosSettings>>();
    private readonly restart = new Subject<void>();

    readonly prises = signal<Prise[]>([]);
    readonly failed = signal(false);
    readonly orderError = signal('');
    // Par ordre alphabétique, les lampes sans pièce à la fin. Deux cartes peuvent servir la même pièce, « Salon » ou « salon ».
    readonly rooms = computed(() => {
        const all = this.lamps();
        if (!all) return null;
        const roomOf = ({ room }: { room: string | null }) => room?.toLocaleLowerCase('fr') ?? null;
        return [...new Set(all.map(roomOf))].map(key => {
            const lamps = all.filter(lamp => roomOf(lamp) === key);
            return {
                key, name: lamps[0].room ?? NO_ROOM, lamps, isOnline: lamps.some(lamp => lamp.isOnline),
                timer: this.timers().find(timer => timer.lamp === null && roomOf(timer) === key)
            };
        }).sort((a, b) => Number(a.key === null) - Number(b.key === null) || a.name.localeCompare(b.name, 'fr'));
    });

    constructor() {
        // Relit les lampes chaque seconde, sauf quand la page est cachée (téléphone verrouillé, autre onglet).
        // switchMap : après un ordre, une lecture partie avant lui est abandonnée, elle montrerait l'ancien état.
        merge(fromEvent(this.document, 'visibilitychange'), this.restart, inject(VoixService).ordered).pipe(
            startWith(null),
            switchMap(() => this.document.hidden ? EMPTY : timer(0, REFRESH_MS).pipe(
                exhaustMap(() => this.lumosService.read().pipe(
                    timeout(TIMEOUT_MS),
                    catchError(() => {
                        this.failed.set(true);
                        return EMPTY;
                    })
                ))
            )),
            takeUntilDestroyed()
        ).subscribe(({ lumos, minuteries = [], prises = [] }) => {
            this.lamps.set(lumos);
            this.timers.set(minuteries);
            this.prises.set(prises);
            this.failed.set(false);
        });
    }

    // La lampe à montrer : pour chaque réglage, le dernier demandé, sinon le réel.
    target(lamp: Lumos): Lumos {
        return { ...lamp, ...lamp.wanted, ...this.sending().get(keyOf(lamp)) };
    }

    status(lamp: Lumos): string {
        const target = this.target(lamp);
        if (target.isActive !== lamp.isActive) return target.isActive ? 'Allumage…' : 'Extinction…';
        if (!target.isActive) return 'Éteinte';
        return target.color !== lamp.color || target.brightness !== lamp.brightness ? 'Réglage…' : 'Allumée';
    }

    canOrder(lamp: Lumos): boolean {
        return lamp.isOnline && !this.failed();
    }

    toggle(lamp: Lumos) {
        // Un double appui ne compte que pour un.
        if (this.sending().get(keyOf(lamp))?.isActive !== undefined) return;
        this.order(lamp, { isActive: !this.target(lamp).isActive });
    }

    // Les lampes d'une pièce qui ne sont pas déjà dans cet état, ni injoignables.
    toChange(lamps: Lumos[], isActive: boolean): Lumos[] {
        return lamps.filter(lamp => this.canOrder(lamp) && this.target(lamp).isActive !== isActive);
    }

    switchAll(lamps: Lumos[], isActive: boolean) {
        for (const lamp of this.toChange(lamps, isActive)) this.order(lamp, { isActive });
    }

    anyOn(lamps: Lumos[]): boolean {
        return lamps.some(lamp => this.target(lamp).isActive);
    }

    timerOf(lamp: Lumos): Minuterie | undefined {
        return this.timers().find(timer => timer.lamp !== null && keyOf(timer.lamp) === keyOf(lamp));
    }

    startTimer(target: MinuterieTarget, minutes: number) {
        this.sendTimer(this.lumosService.startTimer(target, minutes));
    }

    cancelTimer(id: string) {
        this.sendTimer(this.lumosService.cancelTimer(id));
    }

    // Refusée ou non, la page se relit : elle montre ce que l'API a gardé.
    private sendTimer(request: Observable<unknown>) {
        this.orderError.set('');
        request.pipe(timeout(TIMEOUT_MS), takeUntilDestroyed(this.destroyRef)).subscribe({
            next: () => this.restart.next(),
            error: (err: HttpErrorResponse) => {
                const refused = err.status >= 400 && err.status < 500;
                this.orderError.set(`Minuterie : ${refused && err.error?.message || "l'API ne répond pas, réessayez."}`);
                this.restart.next();
            }
        });
    }

    // Un ordre vient de partir vers une prise : la lecture en cours montrerait son ancien état.
    refreshPrises(updated: Prise | null) {
        if (updated) this.prises.update(prises => prises.map(prise => keyOf(prise) === keyOf(updated) ? updated : prise));
        this.restart.next();
    }

    order(lamp: Lumos, changes: Partial<LumosSettings>) {
        if (!this.canOrder(lamp)) return;
        const key = keyOf(lamp);
        const sending = this.sending().get(key);
        this.sending.update(all => new Map(all).set(key, { ...sending, ...changes }));
        if (sending) {
            this.queued.set(key, { ...this.queued.get(key), ...changes });
        } else {
            this.send(lamp, changes);
        }
    }

    private send(lamp: Lumos, changes: Partial<LumosSettings>) {
        const key = keyOf(lamp);
        this.orderError.set('');
        this.lumosService.order(lamp, changes).pipe(
            timeout(TIMEOUT_MS),
            takeUntilDestroyed(this.destroyRef)
        ).subscribe({
            next: updated => {
                this.lamps.update(lamps => lamps && lamps.map(l => keyOf(l) === key ? updated : l));
                // Attendre même sans rien en file : l'API répond souvent avant le mouvement suivant du curseur.
                timer(ORDER_GAP_MS).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
                    const next = this.queued.get(key);
                    this.queued.delete(key);
                    if (next) this.send(lamp, next);
                    else this.release(key);
                });
            },
            error: (err: HttpErrorResponse) => {
                this.queued.delete(key);
                this.release(key);
                this.orderError.set(err.status === 409
                    ? `${lamp.name} : la carte est hors ligne, l'ordre n'est pas passé.`
                    : `${lamp.name} : l'ordre n'est pas passé, réessayez.`);
            }
        });
    }

    // Plus rien à envoyer à cette lampe : la page montre de nouveau ce que dit l'API, relue tout de suite.
    private release(key: string) {
        this.sending.update(all => new Map([...all].filter(([k]) => k !== key)));
        this.restart.next();
    }
}
