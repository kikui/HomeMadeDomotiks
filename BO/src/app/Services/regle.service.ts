import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_URL } from '../api';
import { RegleAir } from '../Models/prise.model';
import { Absence, PauseProposal, Regle, ReglesRoom } from '../Models/regle.model';

const URL = API_URL + '/regles';
const ABSENCE_URL = API_URL + '/absence';

@Injectable({
    providedIn: 'root'
})
export class RegleService {

    private httpClient = inject(HttpClient);

    // Les règles, celles des prises (air), et les pièces qu'elles concernent.
    read(): Observable<{ regles: Regle[], rooms: ReglesRoom[], air?: RegleAir[] }> {
        return this.httpClient.get<{ regles: Regle[], rooms: ReglesRoom[], air?: RegleAir[] }>(URL);
    }

    // minutes : null pour reprendre tout de suite.
    setPause(room: string, minutes: number | null): Observable<ReglesRoom[]> {
        return this.httpClient.put<{ rooms: ReglesRoom[] }>(`${URL}/pause`, { room, minutes }).pipe(map(({ rooms }) => rooms));
    }

    // Rend la phrase qui dit ce qui est fait.
    confirmPause(proposal: PauseProposal): Observable<{ done: string }> {
        return this.httpClient.post<{ done: string }>(`${URL}/pause/confirm`, proposal);
    }

    // Sans id : une nouvelle règle. Avec : elle est remplacée en entier.
    save(id: string | null, regle: Omit<Regle, 'id'>): Observable<Regle> {
        return id === null
            ? this.httpClient.post<Regle>(URL, regle)
            : this.httpClient.put<Regle>(`${URL}/${id}`, regle);
    }

    remove(id: string): Observable<void> {
        return this.httpClient.delete<void>(`${URL}/${id}`);
    }

    getAbsence(): Observable<Absence> {
        return this.httpClient.get<Absence>(ABSENCE_URL);
    }

    setAbsence(absence: Pick<Absence, 'isActive' | 'simulates' | 'cleans'>): Observable<Absence> {
        return this.httpClient.put<Absence>(ABSENCE_URL, absence);
    }
}
