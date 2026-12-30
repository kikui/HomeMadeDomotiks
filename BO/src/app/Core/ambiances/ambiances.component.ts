import { DOCUMENT } from '@angular/common';
import { Component, computed, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { catchError, EMPTY, forkJoin, fromEvent, merge, startWith, Subject, switchMap, timeout } from 'rxjs';
import { Ambiance, AmbianceLamp } from '../../Models/ambiance.model';
import { Lumos } from '../../Models/lumos.model';
import { NOT_LOCKED } from '../../Models/porte.model';
import { AmbianceService } from '../../Services/ambiance.service';
import { LumosService } from '../../Services/lumos.service';
import { Action, TIMEOUT_MS } from '../action';

// Une lampe dans le formulaire ; color et brightness valent null si elle n'a pas ce réglage.
interface DraftLamp {
    card: string;
    id: string;
    name: string;
    room: string | null;
    included: boolean;
    isActive: boolean;
    color: string | null;
    brightness: number | null;
}

interface Draft {
    // null : une nouvelle ambiance.
    id: string | null;
    name: string;
    lamps: DraftLamp[];
    locksDoor: boolean;
}

const keyOf = ({ card, id }: { card: string; id: string }) => `${card}/${id}`;

@Component({
    selector: 'app-ambiances',
    imports: [MatButtonModule],
    templateUrl: './ambiances.component.html',
    styleUrl: './ambiances.component.scss'
})
export class AmbiancesComponent {

    private ambianceService = inject(AmbianceService);
    private lumosService = inject(LumosService);
    private document = inject(DOCUMENT);
    private host = inject<ElementRef<HTMLElement>>(ElementRef);

    private readonly lamps = signal<Lumos[]>([]);
    private readonly refresh = new Subject<void>();

    readonly ambiances = signal<Ambiance[] | null>(null);
    readonly failed = signal(false);
    private readonly action = new Action(inject(DestroyRef), () => this.refresh.next());
    readonly done = this.action.done;
    readonly error = this.action.error;
    readonly busy = this.action.busy;
    readonly draft = signal<Draft | null>(null);
    readonly confirmingRemoval = signal(false);
    readonly canSave = computed(() => {
        const draft = this.draft();
        return !!draft && draft.name.trim() !== '' && (draft.locksDoor || draft.lamps.some(lamp => lamp.included)) && !this.busy();
    });

    constructor() {
        // Relit tout au retour sur la page : une ambiance ou une lampe a pu changer depuis un autre appareil.
        merge(fromEvent(this.document, 'visibilitychange'), this.refresh).pipe(
            startWith(null),
            switchMap(() => this.document.hidden ? EMPTY : forkJoin({
                ambiances: this.ambianceService.getAll(), lamps: this.lumosService.getAll()
            }).pipe(
                timeout(TIMEOUT_MS),
                catchError(() => {
                    this.failed.set(true);
                    return EMPTY;
                })
            )),
            takeUntilDestroyed()
        ).subscribe(({ ambiances, lamps }) => {
            this.ambiances.set(ambiances);
            this.lamps.set(lamps);
            this.failed.set(false);
        });
    }

    retry() {
        this.refresh.next();
    }

    // Ce que fait l'ambiance, en une ligne.
    summary({ lamps, locksDoor }: Ambiance): string {
        const on = lamps.filter(lamp => lamp.isActive)
            .map(lamp => this.nameOf(lamp) + (lamp.brightness === undefined ? '' : ` (${lamp.brightness} %)`));
        const off = lamps.filter(lamp => !lamp.isActive).map(lamp => this.nameOf(lamp));
        return [on.length && `Allume : ${on.join(', ')}`, off.length && `Éteint : ${off.join(', ')}`, locksDoor && 'Verrouille la porte']
            .filter(Boolean).join('. ');
    }

    launch(ambiance: Ambiance) {
        this.action.run(this.ambianceService.launch(ambiance.id), ({ missed, isDoorLocked }) => {
            const except = missed.length === 0 ? '' : `, sauf : ${missed.map(lamp => this.nameOf(lamp)).join(', ')}`;
            const door = isDoorLocked === null ? '' : isDoorLocked ? ' La porte est verrouillée.' : ` ${NOT_LOCKED}`;
            const result = except || isDoorLocked === false ? this.error : this.done;
            result.set(`« ${ambiance.name} » est lancée${except}.${door}`);
        });
    }

    // Une nouvelle ambiance part de l'état actuel de toutes les lampes, relu pour l'occasion.
    create() {
        this.action.run(this.lumosService.getAll(), lamps => {
            this.lamps.set(lamps);
            this.open({ id: null, name: '', lamps: lamps.map(lamp => this.toDraft(lamp, true)), locksDoor: false });
        });
    }

    edit({ id, name, lamps, locksDoor }: Ambiance) {
        const saved = new Map(lamps.map(lamp => [keyOf(lamp), lamp]));
        const known = this.lamps().map(lamp => this.toDraft(lamp, saved.has(keyOf(lamp)), saved.get(keyOf(lamp))));
        // Une lampe débranchée reste dans l'ambiance tant qu'on ne la retire pas.
        const knownKeys = new Set(known.map(keyOf));
        const absent = lamps.filter(lamp => !knownKeys.has(keyOf(lamp))).map(lamp => ({
            ...lamp, name: this.nameOf(lamp), room: null, included: true, color: lamp.color ?? null, brightness: lamp.brightness ?? null
        }));
        this.action.clear();
        this.open({ id, name, lamps: [...known, ...absent], locksDoor });
    }

    close() {
        this.draft.set(null);
        this.error.set('');
    }

    rename(name: string) {
        this.draft.update(draft => draft && { ...draft, name });
    }

    setLocksDoor(locksDoor: boolean) {
        this.draft.update(draft => draft && { ...draft, locksDoor });
    }

    change(lamp: DraftLamp, changes: Partial<DraftLamp>) {
        this.draft.update(draft => draft && {
            ...draft, lamps: draft.lamps.map(l => keyOf(l) === keyOf(lamp) ? { ...l, ...changes } : l)
        });
    }

    save() {
        const draft = this.draft();
        if (!draft || !this.canSave()) return;
        // Couleur et intensité ne comptent que pour une lampe à allumer.
        const lamps = draft.lamps.filter(lamp => lamp.included).map(({ card, id, isActive, color, brightness }): AmbianceLamp => ({
            card, id, isActive,
            ...(isActive && color !== null && { color }),
            ...(isActive && brightness !== null && { brightness })
        }));
        this.action.run(this.ambianceService.save(draft.id, { name: draft.name.trim(), lamps, locksDoor: draft.locksDoor }), ({ name }) => {
            this.close();
            this.done.set(`« ${name} » est enregistrée.`);
            this.refresh.next();
        });
    }

    remove() {
        const draft = this.draft();
        if (!draft?.id) return;
        this.action.run(this.ambianceService.remove(draft.id), () => {
            this.close();
            this.done.set('Ambiance supprimée.');
            this.refresh.next();
        });
    }

    private open(draft: Draft) {
        this.confirmingRemoval.set(false);
        this.draft.set(draft);
        // Le formulaire remplace la liste : revenir en haut de la page, où il commence.
        this.host.nativeElement.scrollIntoView?.();
    }

    // Le nom donné par la carte ; à défaut (carte débranchée), les identifiants.
    private nameOf(lamp: { card: string; id: string }): string {
        return this.lamps().find(l => keyOf(l) === keyOf(lamp))?.name ?? `${lamp.id} (carte ${lamp.card})`;
    }

    // saved : ce que l'ambiance prévoit déjà ; sinon l'état actuel. Un réglage que la lampe n'a plus est oublié.
    private toDraft(lamp: Lumos, included: boolean, saved?: AmbianceLamp): DraftLamp {
        const now = { ...lamp, ...lamp.wanted };
        return {
            card: lamp.card,
            id: lamp.id,
            name: lamp.name,
            room: lamp.room,
            included,
            isActive: saved?.isActive ?? now.isActive,
            color: now.color && (saved?.color ?? now.color),
            brightness: now.brightness && (saved?.brightness ?? now.brightness)
        };
    }
}
