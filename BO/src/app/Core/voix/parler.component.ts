import { Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { distinctUntilChanged, EMPTY, filter, map, Observable, retry, startWith, switchMap, timeout } from 'rxjs';
import { NOT_LOCKED } from '../../Models/porte.model';
import { VoixConfirmed, VoixOrder } from '../../Models/voix.model';
import { AmbianceService } from '../../Services/ambiance.service';
import { HoraireService } from '../../Services/horaire.service';
import { LumosService } from '../../Services/lumos.service';
import { ParoleService } from '../../Services/parole.service';
import { RegleService } from '../../Services/regle.service';
import { ReveilService } from '../../Services/reveil.service';
import { VOIX_TIMEOUT_MS, VoixService } from '../../Services/voix.service';
import { Action, TIMEOUT_MS } from '../action';
import { MicroComponent } from './micro.component';

const RETRY_MS = 10_000;

// Commander à la voix depuis toutes les pages : un bouton posé par-dessus, dans le menu, et la réponse au-dessus de lui.
// Ne montre rien tant que le serveur n'a pas la commande vocale ou qu'aucune voix n'est apprise.
@Component({
    selector: 'app-parler',
    imports: [MatButtonModule, MicroComponent, RouterLink],
    template: `
        <div class="answer" [class.quiet]="!done() && !error()">
            <!-- Toujours dans la page, même vide : un lecteur d'écran n'annonce que ce qui change dedans. -->
            <p class="heard" aria-live="polite">{{ done() }}</p>
            @if (error(); as message) {
                <p class="error" role="alert">{{ message }}</p>
            }
            @if (needsPhone()) {
                <a routerLink="/porte">Confirmer l'ouverture</a>
            }
            @if (proposal(); as proposal) {
                <button class="confirm" matButton="filled" type="button" [disabled]="busy()" (click)="confirm(proposal)">Confirmer</button>
            }
            @if (done() || error()) {
                <button class="close" type="button" aria-label="Fermer la réponse" (click)="clear()">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
                </button>
            }
        </div>
        @if (isShown()) {
            <app-micro label="Parler" [busy]="busy()" (begin)="clear()" (failed)="action.error.set($event)" (said)="order($event)" />
        }
    `,
    styleUrl: './parler.component.scss'
})
export class ParlerComponent {

    private voixService = inject(VoixService);
    private ambianceService = inject(AmbianceService);
    private lumosService = inject(LumosService);
    private reveilService = inject(ReveilService);
    private regleService = inject(RegleService);
    private horaireService = inject(HoraireService);
    private parole = inject(ParoleService);
    readonly action = new Action(inject(DestroyRef), () => { });

    private readonly url = signal('');
    readonly busy = this.action.busy;
    // La page « Ma voix » a son propre micro tant que la voix n'est pas apprise.
    readonly isShown = computed(() => this.voixService.canSpeak()
        && !(this.url().startsWith('/voix') && !this.voixService.isLearned()));
    readonly confirmed = signal<VoixConfirmed | null>(null);
    readonly proposal = computed(() => this.confirmed() ? undefined : this.voixService.reply()?.proposal);
    readonly done = computed(() => {
        const reply = this.voixService.reply();
        // Confirmé : ce qui est fait remplace ce qui était proposé.
        return this.confirmed()?.done || (reply ? `${reply.person ? reply.person + ' : ' : ''}« ${reply.text} ». ${reply.done}` : '');
    });
    readonly error = computed(() => {
        const reply = this.confirmed() ?? this.voixService.reply();
        const silent = reply?.missed?.map(({ card, id }) => `${id} (carte ${card})`).join(', ');
        return [this.action.error(), silent && `Sans réponse : ${silent}.`, reply?.isDoorLocked === false && NOT_LOCKED].filter(Boolean).join(' ');
    });
    // Sur la page Porte, la demande s'affiche déjà.
    readonly needsPhone = computed(() => !!this.voixService.reply()?.needsPhone && !this.url().startsWith('/porte'));

    constructor() {
        // Lu à voix haute : ce qui est fait, sans répéter la phrase entendue, puis ce qui a manqué. À part, pour qu'une erreur ne fasse pas relire le reste.
        for (const text of [() => this.confirmed()?.done || this.voixService.reply()?.done || '', this.error]) {
            const told = computed(text);
            effect(() => {
                const said = told();
                untracked(() => this.parole.say(said));
            });
        }
        // La première page est déjà ouverte quand ce bouton naît, dans le menu : partir de l'adresse courante.
        const router = inject(Router);
        router.events.pipe(
            filter(event => event instanceof NavigationEnd),
            startWith(null),
            map(() => router.url),
            distinctUntilChanged(),
            switchMap(url => {
                this.url.set(url);
                // La réponse parlait de la page d'avant ; un enregistrement ou un ordre en cours, lui, continue.
                this.clear();
                // Une voix a pu être apprise ou effacée ailleurs. La page « Ma voix » lit déjà cet état elle-même.
                return url.startsWith('/voix') ? EMPTY : this.voixService.get().pipe(timeout(TIMEOUT_MS), retry({ delay: RETRY_MS }));
            }),
            takeUntilDestroyed()
        ).subscribe();
        // Déconnecté : rien ne reste pour le compte suivant.
        inject(DestroyRef).onDestroy(() => {
            this.parole.hush();
            this.voixService.reset();
        });
    }

    clear() {
        // Sans réponse montrée, ce qui se dit est une alerte : changer de page ne la coupe pas.
        if (this.done() || this.error()) this.parole.hush();
        this.action.clear();
        this.confirmed.set(null);
        this.voixService.reply.set(null);
    }

    confirm(proposal: NonNullable<VoixOrder['proposal']>) {
        this.parole.hush();
        this.action.run(this.send(proposal), confirmed => {
            // Fermée ou déjà suivie d'un autre ordre entre-temps : ne pas répondre à sa place.
            if (this.voixService.reply()?.proposal === proposal) this.confirmed.set(confirmed);
            this.voixService.ordered.next();
        });
    }

    private send(proposal: NonNullable<VoixOrder['proposal']>): Observable<VoixConfirmed> {
        switch (proposal.action) {
            case 'launch': return this.ambianceService.confirm(proposal);
            case 'off': case 'switch': return this.lumosService.confirm(proposal);
            case 'pause': return this.regleService.confirmPause(proposal);
            case 'skip': case 'restore': return this.horaireService.confirm(proposal);
            default: return this.reveilService.confirm(proposal);
        }
    }

    order(wav: Blob) {
        this.action.run(this.voixService.order(wav), () => { }, VOIX_TIMEOUT_MS);
    }
}
