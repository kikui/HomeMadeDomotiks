import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_URL } from '../api';
import { Horaire } from '../Models/horaire.model';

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
    save(id: string | null, horaire: Omit<Horaire, 'id' | 'last'>): Observable<Horaire> {
        return id === null
            ? this.httpClient.post<Horaire>(URL, horaire)
            : this.httpClient.put<Horaire>(`${URL}/${id}`, horaire);
    }

    remove(id: string): Observable<void> {
        return this.httpClient.delete<void>(`${URL}/${id}`);
    }
}
