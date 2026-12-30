import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { Observable, Subject, tap } from 'rxjs';
import { API_URL } from '../api';
import { Voix, VoixOrder } from '../Models/voix.model';

const URL = API_URL + '/voix';
// Le premier ordre attend que le serveur charge ses modèles.
export const VOIX_TIMEOUT_MS = 45_000;

@Injectable({
    providedIn: 'root'
})
export class VoixService {

    private httpClient = inject(HttpClient);

    // Relu à chaque page par le bouton « Parler », pour toutes. null : pas encore lu.
    readonly state = signal<Voix | null>(null);
    // Au moins une voix apprise dans la maison, pas forcément celle du compte connecté.
    readonly canSpeak = computed(() => !!this.state()?.isInstalled && this.state()!.voices > 0);
    readonly isLearned = computed(() => {
        const state = this.state();
        return !!state && state.learned >= state.phrases.length;
    });
    // La réponse au dernier ordre, montrée par le bouton jusqu'à ce qu'on la ferme ou change de page.
    readonly reply = signal<VoixOrder | null>(null);
    // Un ordre vient d'être suivi : la page ouverte se relit sans attendre.
    readonly ordered = new Subject<void>();

    reset() {
        this.state.set(null);
        this.reply.set(null);
    }

    get(): Observable<Voix> {
        return this.httpClient.get<Voix>(URL).pipe(tap(state => this.state.set(state)));
    }

    // wav : ce que rend Micro. Apprend la phrase suivante de la voix du compte connecté.
    learn(wav: Blob): Observable<Voix> {
        return this.httpClient.post<Voix>(URL + '/phrases', wav).pipe(tap(state => this.state.set(state)));
    }

    forget(): Observable<unknown> {
        return this.httpClient.delete(URL, { responseType: 'text' });
    }

    order(wav: Blob): Observable<VoixOrder> {
        return this.httpClient.post<VoixOrder>(URL + '/ordre', wav).pipe(tap(reply => {
            this.reply.set(reply);
            this.ordered.next();
        }));
    }
}
