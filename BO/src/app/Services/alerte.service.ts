import { DOCUMENT } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { catchError, EMPTY, exhaustMap, finalize, fromEvent, map, merge, Observable, startWith, Subject, switchMap, tap, timeout, timer } from 'rxjs';
import { API_URL } from '../api';
import { Alerte, Alertes, Seuils } from '../Models/alerte.model';

const REFRESH_MS = 10_000;
const TIMEOUT_MS = 5000;

const pathOf = ({ card, id }: { card: string; id: string }) => `${API_URL}/alertes/${card}/${id}`;

@Injectable({
    providedIn: 'root'
})
export class AlerteService {

    private httpClient = inject(HttpClient);
    private document = inject(DOCUMENT);
    private readonly asked = new Subject<void>();

    // Relu par le menu, pour toutes les pages. null : pas encore lu.
    readonly state = signal<Alertes | null>(null);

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

    forget(alerte: Alerte): Observable<void> {
        return this.httpClient.delete(pathOf(alerte)).pipe(map(() => undefined));
    }
}
