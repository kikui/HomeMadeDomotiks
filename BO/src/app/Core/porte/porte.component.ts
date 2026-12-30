import { DOCUMENT } from '@angular/common';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { catchError, EMPTY, exhaustMap, fromEvent, map, merge, Observable, startWith, Subject, switchMap, timeout, timer } from 'rxjs';
import { Porte } from '../../Models/porte.model';
import { PHONE_TIMEOUT_MS, PorteService } from '../../Services/porte.service';
import { VoixService } from '../../Services/voix.service';
import { Action, TIMEOUT_MS } from '../action';
import { AlertesComponent } from '../capteurs/alertes.component';
import { LienVoixComponent } from '../voix/lien-voix.component';

// Une demande faite à voix haute sur un autre appareil doit vite apparaître ici.
const REFRESH_MS = 2000;
// Délais proposés avant le verrouillage automatique, en minutes.
const DELAYS = [1, 2, 5, 10, 30];

@Component({
    selector: 'app-porte',
    imports: [AlertesComponent, LienVoixComponent, MatButtonModule],
    templateUrl: './porte.component.html',
    styleUrl: './porte.component.scss'
})
export class PorteComponent {

    private porteService = inject(PorteService);
    private voixService = inject(VoixService);
    private document = inject(DOCUMENT);

    // Relire la page, dans tant de millisecondes.
    private readonly refresh = new Subject<number>();
    private readonly action = new Action(inject(DestroyRef), () => this.refresh.next(0));
    readonly error = this.action.error;
    readonly busy = this.action.busy;

    // Sans commande vocale sur le serveur, personne ne peut demander l'ouverture.
    readonly isDeaf = computed(() => this.voixService.state()?.isInstalled === false);

    readonly porte = signal<Porte | null>(null);
    readonly failed = signal(false);
    readonly isStuck = computed(() => this.failed() || this.busy() || !this.porte()?.isOnline);

    readonly status = computed(() => {
        const isLocked = this.porte()?.isLocked ?? null;
        return isLocked === null ? 'État inconnu' : isLocked ? 'Verrouillée' : 'Ouverte';
    });

    // Avec celui de l'API, même s'il n'est pas proposé : la liste montre toujours le vrai réglage.
    readonly delays = computed(() => {
        const current = this.porte()?.lockAfterMinutes ?? null;
        return current === null || DELAYS.includes(current) ? DELAYS : [...DELAYS, current].sort((a, b) => a - b);
    });

    constructor() {
        // Relu sans arrêt, sauf page cachée. Après un geste, la lecture en cours est abandonnée : elle montrerait l'ancien état.
        merge(fromEvent(this.document, 'visibilitychange').pipe(map(() => 0)), this.refresh, this.voixService.ordered.pipe(map(() => 0))).pipe(
            startWith(0),
            switchMap(delay => this.document.hidden ? EMPTY : timer(delay, REFRESH_MS).pipe(
                exhaustMap(() => this.porteService.get().pipe(
                    timeout(TIMEOUT_MS),
                    catchError(() => {
                        this.failed.set(true);
                        return EMPTY;
                    })
                ))
            )),
            takeUntilDestroyed()
        ).subscribe(porte => {
            this.porte.set(porte);
            this.failed.set(false);
        });
    }

    lock() {
        if (!this.isStuck()) this.send(this.porteService.lock());
    }

    setLockAfter(minutes: string) {
        this.send(this.porteService.setLockAfter(minutes ? +minutes : null));
    }

    confirm({ request, phone }: Porte) {
        if (request && phone && !this.isStuck()) this.send(this.porteService.confirm(request.challenge, phone.id), PHONE_TIMEOUT_MS);
    }

    cancel() {
        this.send(this.porteService.cancel());
    }

    addPhone() {
        this.send(this.porteService.addPhone(), PHONE_TIMEOUT_MS);
    }

    removePhone({ phone }: Porte) {
        if (phone) this.send(this.porteService.removePhone(phone.id), PHONE_TIMEOUT_MS);
    }

    time(at: string): string {
        return new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    }

    when(at: string): string {
        return `${new Date(at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} à ${this.time(at)}`;
    }

    private send(request: Observable<Porte>, timeoutMs?: number) {
        this.action.run(request, porte => {
            // « Confirmez sur votre téléphone » n'est plus vrai.
            this.voixService.reply.set(null);
            this.porte.set(porte);
            this.refresh.next(REFRESH_MS);
        }, timeoutMs);
    }
}
