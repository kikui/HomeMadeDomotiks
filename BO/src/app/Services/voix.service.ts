import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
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

    get(): Observable<Voix> {
        return this.httpClient.get<Voix>(URL);
    }

    // wav : ce que rend Micro. Apprend la phrase suivante de la voix du compte connecté.
    learn(wav: Blob): Observable<Voix> {
        return this.httpClient.post<Voix>(URL + '/phrases', wav);
    }

    forget(): Observable<unknown> {
        return this.httpClient.delete(URL, { responseType: 'text' });
    }

    order(wav: Blob): Observable<VoixOrder> {
        return this.httpClient.post<VoixOrder>(URL + '/ordre', wav);
    }
}
