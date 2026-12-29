import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_URL } from '../api';
import { Lumos, LumosSettings } from '../Models/lumos.model';

@Injectable({
    providedIn: 'root'
})
export class LumosService {

    private httpClient = inject(HttpClient);

    getAll(): Observable<Lumos[]> {
        return this.httpClient.get<{ lumos: Lumos[] }>(API_URL + '/lumos').pipe(map(({ lumos }) => lumos));
    }

    // Rend la lampe avec l'ordre en attente : elle ne change qu'une fois la carte passée.
    order({ card, id }: Lumos, changes: Partial<LumosSettings>): Observable<Lumos> {
        return this.httpClient.put<Lumos>(`${API_URL}/lumos/${card}/${id}`, changes);
    }
}
