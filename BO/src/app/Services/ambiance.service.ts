import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_URL } from '../api';
import { Ambiance, AmbianceLaunch, AmbianceProposal } from '../Models/ambiance.model';

const URL = API_URL + '/ambiances';

@Injectable({
    providedIn: 'root'
})
export class AmbianceService {

    private httpClient = inject(HttpClient);

    getAll(): Observable<Ambiance[]> {
        return this.httpClient.get<{ ambiances: Ambiance[] }>(URL).pipe(map(({ ambiances }) => ambiances));
    }

    // Sans id : une nouvelle ambiance. Avec : elle est remplacée en entier.
    save(id: string | null, ambiance: Omit<Ambiance, 'id'>): Observable<Ambiance> {
        return id === null
            ? this.httpClient.post<Ambiance>(URL, ambiance)
            : this.httpClient.put<Ambiance>(`${URL}/${id}`, ambiance);
    }

    remove(id: string): Observable<void> {
        return this.httpClient.delete<void>(`${URL}/${id}`);
    }

    // Rend aussi la phrase qui dit ce qui est fait.
    confirm(proposal: AmbianceProposal): Observable<Omit<AmbianceLaunch, 'ordered'> & { done: string }> {
        return this.httpClient.post<Omit<AmbianceLaunch, 'ordered'> & { done: string }>(`${URL}/confirm`, proposal);
    }

    launch(id: string): Observable<AmbianceLaunch> {
        return this.httpClient.post<AmbianceLaunch>(`${URL}/${id}/launch`, null);
    }
}
