import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_URL } from '../api';
import { Horaire, HoraireProposal, HoraireSettings } from '../Models/horaire.model';

const URL = API_URL + '/horaires';

@Injectable({
    providedIn: 'root'
})
export class HoraireService {

    private httpClient = inject(HttpClient);

    getAll(): Observable<Horaire[]> {
        return this.httpClient.get<{ horaires: Horaire[] }>(URL).pipe(map(({ horaires }) => horaires));
    }

    // Sans id : un nouvel horaire. Avec : il est remplacé en entier.
    save(id: string | null, horaire: HoraireSettings): Observable<Horaire> {
        return id === null
            ? this.httpClient.post<Horaire>(URL, horaire)
            : this.httpClient.put<Horaire>(`${URL}/${id}`, horaire);
    }

    // Un seul jour, « AAAA-MM-JJ » : sauté, ou rétabli.
    setSkipped(id: string, day: string, isSkipped: boolean): Observable<Horaire> {
        return this.httpClient.put<Horaire>(`${URL}/${id}/skipped`, { day, isSkipped });
    }

    // Rend la phrase qui dit ce qui est fait.
    confirm(proposal: HoraireProposal): Observable<{ done: string }> {
        return this.httpClient.post<{ done: string }>(`${URL}/confirm`, proposal);
    }

    remove(id: string): Observable<void> {
        return this.httpClient.delete<void>(`${URL}/${id}`);
    }
}
