import { DOCUMENT } from '@angular/common';
import { Component, computed, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { catchError, EMPTY, forkJoin, fromEvent, merge, startWith, Subject, switchMap, timeout } from 'rxjs';
import { Ambiance, AmbianceLamp } from '../../Models/ambiance.model';
import { Lumos } from '../../Models/lumos.model';
import { NOT_LOCKED } from '../../Models/porte.model';
import { Prise } from '../../Models/prise.model';
import { Target } from '../../Models/regle.model';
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

// Une prise dans le formulaire : à éteindre, ou laissée comme elle est.
interface DraftPlug extends Target {
    name: string;
    room: string | null;
    included: boolean;
}

interface Draft {
    // null : une nouvelle ambiance.
    id: string | null;
    name: string;
    lamps: DraftLamp[];
    plugs: DraftPlug[];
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
    private readonly plugs = signal<Prise[]>([]);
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
        return !!draft && draft.name.trim() !== '' && (draft.locksDoor || [...draft.lamps, ...draft.plugs].some(({ included }) => included)) && !this.busy();
    });

    constructor() {
        // Relit tout au retour sur la page : une ambiance ou une lampe a pu changer depuis un autre appareil.
        merge(fromEvent(this.document, 'visibilitychange'), this.refresh).pipe(
            startWith(null),
            switchMap(() => this.document.hidden ? EMPTY : forkJoin({
                ambiances: this.ambianceService.getAll(), house: this.lumosService.read()
            }).pipe(
                timeout(TIMEOUT_MS),
                catchError(() => {
                    this.failed.set(true);
                    return EMPTY;
                })
            )),
            takeUntilDestroyed()
        ).subscribe(({ ambiances, house }) => {
            this.ambiances.set(ambiances);
            this.keep(house);
            this.failed.set(false);
        });
    }

    retry() {
        this.refresh.next();
    }

    // Ce que fait l'ambiance, en une ligne.
    summary({ lamps, plugsOff, locksDoor }: Ambiance): string {
        const on = lamps.filter(lamp => lamp.isActive)
            .map(lamp => this.nameOf(lamp) + (lamp.brightness === undefined ? '' : ` (${lamp.brightness} %)`));
        const off = [...lamps.filter(lamp => !lamp.isActive).map(lamp => this.nameOf(lamp)), ...plugsOff.map(plug => this.plugNameOf(plug))];
        return [on.length && `Allume : ${on.join(', ')}`, off.length && `Éteint : ${off.join(', ')}`, locksDoor && 'Verrouille la porte']
            .filter(Boolean).join('. ');
    }

    launch(ambiance: Ambiance) {
        this.action.run(this.ambianceService.launch(ambiance.id), ({ missed, isDoorLocked }) => {
            const except = missed.length === 0 ? '' : `, sauf : ${missed.map(one => one.isPlug ? this.plugNameOf(one) : this.nameOf(one)).join(', ')}`;
            const door = isDoorLocked === null ? '' : isDoorLocked ? ' La porte est verrouillée.' : ` ${NOT_LOCKED}`;
            const result = except || isDoorLocked === false ? this.error : this.done;
            result.set(`« ${ambiance.name} » est lancée${except}.${door}`);
        });
    }

    // Une nouvelle ambiance part de l'état actuel de toutes les lampes, relu pour l'occasion.
    create() {
        this.action.run(this.lumosService.read(), house => {
            this.keep(house);
            this.open({
                id: null, name: '', lamps: this.lamps().map(lamp => this.toDraft(lamp, true)),
                // Rien de coché : arrêter un appareil se choisit.
                plugs: this.plugs().map(plug => ({ ...plug, included: false })), locksDoor: false
            });
        });
    }

    edit({ id, name, lamps, plugsOff, locksDoor }: Ambiance) {
        const saved = new Map(lamps.map(lamp => [keyOf(lamp), lamp]));
        const known = this.lamps().map(lamp => this.toDraft(lamp, saved.has(keyOf(lamp)), saved.get(keyOf(lamp))));
        // Une lampe débranchée reste dans l'ambiance tant qu'on ne la retire pas.
        const knownKeys = new Set(known.map(keyOf));
        const absent = lamps.filter(lamp => !knownKeys.has(keyOf(lamp))).map(lamp => ({
            ...lamp, name: this.nameOf(lamp), room: null, included: true, color: lamp.color ?? null, brightness: lamp.brightness ?? null
        }));
        // De même pour une prise.
        const stopped = new Set(plugsOff.map(keyOf));
        const plugs = this.plugs().map(plug => ({ ...plug, included: stopped.has(keyOf(plug)) }));
        const plugKeys = new Set(plugs.map(keyOf));
        const absentPlugs = plugsOff.filter(plug => !plugKeys.has(keyOf(plug)))
            .map(plug => ({ ...plug, name: this.plugNameOf(plug), room: null, included: true }));
        this.action.clear();
        this.open({ id, name, lamps: [...known, ...absent], plugs: [...plugs, ...absentPlugs], locksDoor });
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

    stop(plug: DraftPlug, included: boolean) {
        this.draft.update(draft => draft && {
            ...draft, plugs: draft.plugs.map(p => keyOf(p) === keyOf(plug) ? { ...p, included } : p)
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
        const plugsOff = draft.plugs.filter(plug => plug.included).map(({ card, id }) => ({ card, id }));
        this.action.run(this.ambianceService.save(draft.id, { name: draft.name.trim(), lamps, plugsOff, locksDoor: draft.locksDoor }), ({ name }) => {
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

    private keep({ lumos, prises = [] }: { lumos: Lumos[], prises?: Prise[] }) {
        this.lamps.set(lumos);
        this.plugs.set(prises);
    }

    // Le nom donné par la carte ; à défaut (carte débranchée), les identifiants.
    private nameOf(lamp: { card: string; id: string }): string {
        return this.lamps().find(l => keyOf(l) === keyOf(lamp))?.name ?? `${lamp.id} (carte ${lamp.card})`;
    }

    private plugNameOf(plug: Target): string {
        return this.plugs().find(p => keyOf(p) === keyOf(plug))?.name ?? `${plug.id} (carte ${plug.card})`;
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
