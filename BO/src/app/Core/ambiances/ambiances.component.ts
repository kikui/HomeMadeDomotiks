import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { catchError, EMPTY, forkJoin, fromEvent, merge, Observable, startWith, Subject, switchMap, timeout } from 'rxjs';
import { Ambiance, AmbianceLamp } from '../../Models/ambiance.model';
import { Lumos } from '../../Models/lumos.model';
import { AmbianceService } from '../../Services/ambiance.service';
import { LumosService } from '../../Services/lumos.service';

// Sur un téléphone qui change de réseau, un appel peut rester sans réponse ni erreur.
const TIMEOUT_MS = 5000;

// Une lampe dans le formulaire ; color et brightness valent null si elle n'a pas ce réglage.
interface DraftLamp {
    card: string;
    id: string;
    name: string;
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
    private destroyRef = inject(DestroyRef);
    private host = inject<ElementRef<HTMLElement>>(ElementRef);

    private readonly lamps = signal<Lumos[]>([]);
    private readonly refresh = new Subject<void>();

    readonly ambiances = signal<Ambiance[] | null>(null);
    readonly failed = signal(false);
    // Ce que la dernière action a donné.
    readonly done = signal('');
    readonly error = signal('');
    // Un appel est en cours : un double appui ne compte que pour un.
    readonly busy = signal(false);
    readonly draft = signal<Draft | null>(null);
    readonly confirmingRemoval = signal(false);
    readonly canSave = computed(() => {
        const draft = this.draft();
        return !!draft && draft.name.trim() !== '' && draft.lamps.some(lamp => lamp.included) && !this.busy();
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
    summary({ lamps }: Ambiance): string {
        const on = lamps.filter(lamp => lamp.isActive)
            .map(lamp => this.nameOf(lamp) + (lamp.brightness === undefined ? '' : ` (${lamp.brightness} %)`));
        const off = lamps.filter(lamp => !lamp.isActive).map(lamp => this.nameOf(lamp));
        return [on.length && `Allume : ${on.join(', ')}`, off.length && `Éteint : ${off.join(', ')}`]
            .filter(Boolean).join('. ');
    }

    launch(ambiance: Ambiance) {
        this.call(this.ambianceService.launch(ambiance.id), ({ missed }) => {
            if (missed.length === 0) this.done.set(`« ${ambiance.name} » est lancée.`);
            else this.error.set(`« ${ambiance.name} » est lancée, sauf : ${missed.map(lamp => this.nameOf(lamp)).join(', ')}.`);
        });
    }

    // Une nouvelle ambiance part de l'état actuel de toutes les lampes, relu pour l'occasion.
    create() {
        this.call(this.lumosService.getAll(), lamps => {
            this.lamps.set(lamps);
            this.open({ id: null, name: '', lamps: lamps.map(lamp => this.toDraft(lamp, true)) });
        });
    }

    edit({ id, name, lamps }: Ambiance) {
        const saved = new Map(lamps.map(lamp => [keyOf(lamp), lamp]));
        const known = this.lamps().map(lamp => this.toDraft(lamp, saved.has(keyOf(lamp)), saved.get(keyOf(lamp))));
        // Une lampe débranchée reste dans l'ambiance tant qu'on ne la retire pas.
        const knownKeys = new Set(known.map(keyOf));
        const absent = lamps.filter(lamp => !knownKeys.has(keyOf(lamp))).map(lamp => ({
            ...lamp, name: this.nameOf(lamp), included: true, color: lamp.color ?? null, brightness: lamp.brightness ?? null
        }));
        this.done.set('');
        this.error.set('');
        this.open({ id, name, lamps: [...known, ...absent] });
    }

    close() {
        this.draft.set(null);
        this.error.set('');
    }

    rename(name: string) {
        this.draft.update(draft => draft && { ...draft, name });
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
        this.call(this.ambianceService.save(draft.id, { name: draft.name.trim(), lamps }), ({ name }) => {
            this.close();
            this.done.set(`« ${name} » est enregistrée.`);
            this.refresh.next();
        });
    }

    remove() {
        const draft = this.draft();
        if (!draft?.id) return;
        this.call(this.ambianceService.remove(draft.id), () => {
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
            included,
            isActive: saved?.isActive ?? now.isActive,
            color: now.color && (saved?.color ?? now.color),
            brightness: now.brightness && (saved?.brightness ?? now.brightness)
        };
    }

    private call<T>(request: Observable<T>, next: (result: T) => void) {
        if (this.busy()) return;
        this.busy.set(true);
        this.done.set('');
        this.error.set('');
        request.pipe(timeout(TIMEOUT_MS), takeUntilDestroyed(this.destroyRef)).subscribe({
            next: result => {
                this.busy.set(false);
                next(result);
            },
            error: (err: HttpErrorResponse) => {
                this.busy.set(false);
                // Un refus de l'API (4xx) dit pourquoi ; le reste est une panne.
                const refused = err.status >= 400 && err.status < 500;
                this.error.set(refused && err.error?.message || "L'API ne répond pas, réessayez dans un instant.");
                // Supprimée depuis un autre appareil : la liste n'est plus à jour.
                if (err.status === 404) this.refresh.next();
            }
        });
    }
}
