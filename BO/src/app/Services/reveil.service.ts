import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_URL } from '../api';
import { Reveil, ReveilProposal, ReveilSettings } from '../Models/reveil.model';

const URL = API_URL + '/reveils';

@Injectable({
    providedIn: 'root'
})
export class ReveilService {

    private httpClient = inject(HttpClient);

    getAll(): Observable<Reveil[]> {
        return this.httpClient.get<{ reveils: Reveil[] }>(URL).pipe(map(({ reveils }) => reveils));
    }

    // Sans id : un nouveau réveil. Avec : il est remplacé en entier.
    save(id: string | null, reveil: ReveilSettings): Observable<Reveil> {
        return id === null
            ? this.httpClient.post<Reveil>(URL, reveil)
            : this.httpClient.put<Reveil>(`${URL}/${id}`, reveil);
    }

    // Rend la phrase qui dit ce qui est fait.
    confirm(proposal: ReveilProposal): Observable<{ done: string }> {
        return this.httpClient.post<{ done: string }>(`${URL}/confirm`, proposal);
    }

    // Un seul jour, « AAAA-MM-JJ » : sauté, ou rétabli.
    setSkipped(id: string, day: string, isSkipped: boolean): Observable<Reveil> {
        return this.httpClient.put<Reveil>(`${URL}/${id}/skipped`, { day, isSkipped });
    }

    remove(id: string): Observable<void> {
        return this.httpClient.delete<void>(`${URL}/${id}`);
    }
}
