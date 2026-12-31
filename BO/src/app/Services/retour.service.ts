import { DOCUMENT } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { catchError, EMPTY, exhaustMap, finalize, fromEvent, map, merge, Observable, of, startWith, Subject, switchMap, tap, timeout, timer } from 'rxjs';
import { API_URL } from '../api';
import { Absence, Retour } from '../Models/regle.model';
import { AuthService } from './auth.service';
import { VoixService } from './voix.service';

const URL = API_URL + '/absence';
const REFRESH_MS = 10_000;
const TIMEOUT_MS = 5000;
const CLOSED = 'closedReturn';

type Shown = { backAt: string, text: string };

// Le résumé du retour d'absence, montré par le menu sur toutes les pages jusqu'à ce qu'on le ferme.
@Injectable({
    providedIn: 'root'
})
export class RetourService {

    private httpClient = inject(HttpClient);
    private document = inject(DOCUMENT);
    private authService = inject(AuthService);
    private voixService = inject(VoixService);
    private readonly asked = new Subject<void>();

    // null : rien à montrer.
    readonly shown = signal<Shown | null>(null);

    // Relit sans arrêt, sauf page cachée. Le résumé lui-même, plus lourd pour l'API, ne se demande qu'une fois par retour.
    watch(): Observable<unknown> {
        return merge(fromEvent(this.document, 'visibilitychange'), this.asked, this.voixService.ordered).pipe(
            startWith(null),
            switchMap(() => this.document.hidden ? EMPTY : timer(0, REFRESH_MS).pipe(exhaustMap(() => this.read()))),
            // Fermé pendant la lecture : ne pas le remontrer.
            tap(retour => this.shown.set(retour && this.isClosed(retour.backAt) ? null : retour)),
            // Déconnecté : le compte suivant n'a pas forcément droit au même résumé.
            finalize(() => this.shown.set(null))
        );
    }

    private read(): Observable<Shown | null> {
        return this.httpClient.get<Pick<Absence, 'backAt'>>(URL).pipe(
            timeout(TIMEOUT_MS),
            switchMap(({ backAt }) => {
                if (!backAt || this.isClosed(backAt)) return of(null);
                const shown = this.shown();
                if (shown?.backAt === backAt) return of(shown);
                return this.httpClient.get<Retour>(URL + '/resume').pipe(
                    timeout(TIMEOUT_MS),
                    map(({ backAt, text }) => backAt && text ? { backAt, text } : null)
                );
            }),
            // Une panne garde ce qui est montré : chaque page dit déjà que l'API ne répond pas.
            catchError(() => EMPTY)
        );
    }

    // Après un départ ou un retour : relire tout de suite.
    reload() {
        this.asked.next();
    }

    // Sur cet appareil et pour ce compte seulement : quelqu'un d'autre ne l'a pas forcément lu.
    close() {
        const shown = this.shown();
        if (!shown) return;
        localStorage.setItem(CLOSED, this.keyOf(shown.backAt));
        this.shown.set(null);
    }

    private isClosed(backAt: string): boolean {
        return localStorage.getItem(CLOSED) === this.keyOf(backAt);
    }

    private keyOf(backAt: string): string {
        return `${this.authService.userId()} ${backAt}`;
    }
}
