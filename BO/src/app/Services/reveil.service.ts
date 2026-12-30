import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_URL } from '../api';
import { Reveil, ReveilSettings } from '../Models/reveil.model';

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

    remove(id: string): Observable<void> {
        return this.httpClient.delete<void>(`${URL}/${id}`);
    }
}
