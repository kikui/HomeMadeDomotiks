import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_URL } from '../api';
import { Lumos, LumosSettings } from '../Models/lumos.model';
import { Minuterie, MinuterieTarget } from '../Models/minuterie.model';
import { Prise } from '../Models/prise.model';

@Injectable({
    providedIn: 'root'
})
export class LumosService {

    private httpClient = inject(HttpClient);

    getAll(): Observable<Lumos[]> {
        return this.read().pipe(map(({ lumos }) => lumos));
    }

    // Les lampes, leurs minuteries et les prises, au même instant.
    read(): Observable<{ lumos: Lumos[], minuteries?: Minuterie[], prises?: Prise[] }> {
        return this.httpClient.get<{ lumos: Lumos[], minuteries?: Minuterie[], prises?: Prise[] }>(API_URL + '/lumos');
    }

    // Rend la lampe avec l'ordre en attente : elle ne change qu'une fois la carte passée.
    order({ card, id }: Lumos, changes: Partial<LumosSettings>): Observable<Lumos> {
        return this.httpClient.put<Lumos>(`${API_URL}/lumos/${card}/${id}`, changes);
    }

    // Éteint au bout de ce temps ; remplace la minuterie de cette lampe ou de cette pièce, s'il y en a une.
    startTimer(target: MinuterieTarget, minutes: number): Observable<Minuterie> {
        return this.httpClient.post<Minuterie>(API_URL + '/minuteries', { ...target, minutes });
    }

    cancelTimer(id: string): Observable<void> {
        return this.httpClient.delete<void>(`${API_URL}/minuteries/${id}`);
    }
}
