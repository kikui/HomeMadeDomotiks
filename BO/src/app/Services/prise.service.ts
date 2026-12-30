import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import { Prise, RegleAir } from '../Models/prise.model';

const AIR_URL = API_URL + '/air';

// Les prises se lisent avec les lampes (LumosService.read), leurs règles avec les autres (RegleService.read).
@Injectable({
    providedIn: 'root'
})
export class PriseService {

    private httpClient = inject(HttpClient);

    // Rend la prise avec l'ordre en attente : elle ne change qu'une fois la carte passée.
    order({ card, id }: Prise, isActive: boolean): Observable<Prise> {
        return this.httpClient.put<Prise>(`${API_URL}/prises/${card}/${id}`, { isActive });
    }

    // Sans id : une nouvelle règle. Avec : elle est remplacée en entier.
    saveRule(id: string | null, regle: Omit<RegleAir, 'id'>): Observable<RegleAir> {
        return id === null ? this.httpClient.post<RegleAir>(AIR_URL, regle) : this.httpClient.put<RegleAir>(`${AIR_URL}/${id}`, regle);
    }

    removeRule(id: string): Observable<void> {
        return this.httpClient.delete<void>(`${AIR_URL}/${id}`);
    }
}
