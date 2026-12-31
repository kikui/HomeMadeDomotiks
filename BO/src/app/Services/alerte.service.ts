import { DOCUMENT } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { catchError, EMPTY, exhaustMap, finalize, fromEvent, map, merge, Observable, startWith, Subject, switchMap, tap, timeout, timer } from 'rxjs';
import { API_URL } from '../api';
import { AlerteAppareil, AlerteCapteur, AlerteCarte, AlertePassage, AlertePrise, Alertes, Passages, SeuilPrises, Seuils } from '../Models/alerte.model';

const REFRESH_MS = 10_000;
const TIMEOUT_MS = 5000;

// Sans id : la carte entière.
const pathOf = ({ card, id }: { card: string; id: string | null }) => `${API_URL}/alertes/${card}${id === null ? '' : '/' + id}`;

@Injectable({
    providedIn: 'root'
})
export class AlerteService {

    private httpClient = inject(HttpClient);
    private document = inject(DOCUMENT);
    private readonly asked = new Subject<void>();

    // Relu par le menu, pour toutes les pages. null : pas encore lu.
    readonly state = signal<Alertes | null>(null);
    // Chacune dans la page qui la concerne : les lampes injoignables et les prises oubliées dans Lumos, le robot dans Robot, la serrure dans Porte, le reste dans Capteurs.
    readonly lumos = computed(() => (this.state()?.alertes ?? []).filter((alerte): alerte is AlerteCarte | AlertePrise => alerte.kind === 'card' || alerte.kind === 'plug'));
    readonly sensors = computed(() => (this.state()?.alertes ?? []).filter((alerte): alerte is AlerteCapteur | AlertePassage => ['presence', 'silent', 'drop', 'cold', 'hot', 'humid'].includes(alerte.kind)));
    readonly robot = computed(() => this.about('robot'));
    readonly door = computed(() => this.about('lock'));

    // undefined : pas encore lu.
    readonly plugHours = computed(() => this.state()?.prises?.hours);

    // undefined : pas encore lu.
    readonly passages = computed(() => this.state()?.passages);

    // Les seuils d'un capteur ; null : pas encore lus.
    seuilsOf({ card, id }: { card: string; id: string }): Seuils | null {
        return this.state()?.seuils.find(one => one.card === card && one.id === id) ?? null;
    }

    private about(kind: AlerteAppareil['kind']): AlerteAppareil[] {
        return (this.state()?.alertes ?? []).filter((alerte): alerte is AlerteAppareil => alerte.kind === kind);
    }

    // Relit sans arrêt, sauf page cachée. Une panne garde les dernières alertes : chaque page dit déjà que l'API ne répond pas.
    watch(): Observable<Alertes> {
        return merge(fromEvent(this.document, 'visibilitychange'), this.asked).pipe(
            startWith(null),
            switchMap(() => this.document.hidden ? EMPTY : timer(0, REFRESH_MS).pipe(exhaustMap(() =>
                this.httpClient.get<Alertes>(API_URL + '/alertes').pipe(timeout(TIMEOUT_MS), catchError(() => EMPTY))))),
            tap(state => this.state.set(state)),
            // Déconnecté : rien ne reste pour le compte suivant.
            finalize(() => this.state.set(null))
        );
    }

    // Après un geste : relire tout de suite.
    reload() {
        this.asked.next();
    }

    save({ card, id, ...seuils }: Seuils): Observable<Seuils> {
        return this.httpClient.put<Seuils>(pathOf({ card, id }), seuils);
    }

    savePlugs(hours: number | null): Observable<SeuilPrises> {
        return this.httpClient.put<SeuilPrises>(API_URL + '/alertes/prises', { hours });
    }

    // Prévenir, ou non, quand ce capteur voit quelqu'un pendant une absence.
    watchRoom({ card, id }: { card: string; id: string }, isWatched: boolean): Observable<Passages> {
        return this.httpClient.put<Passages>(`${API_URL}/alertes/passages/${card}/${id}`, { isWatched });
    }

    // « J'ai vu » : l'alerte s'en va, le journal la garde.
    dismiss({ card, id }: AlertePassage): Observable<void> {
        return this.httpClient.delete(`${API_URL}/alertes/passages/${card}/${id}`).pipe(map(() => undefined));
    }

    forget(alerte: AlerteCapteur | AlerteCarte): Observable<void> {
        return this.httpClient.delete(pathOf(alerte)).pipe(map(() => undefined));
    }
}
