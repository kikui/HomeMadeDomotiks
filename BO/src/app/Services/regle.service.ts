import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_URL } from '../api';
import { Absence, Regle } from '../Models/regle.model';

const URL = API_URL + '/regles';
const ABSENCE_URL = API_URL + '/absence';

@Injectable({
    providedIn: 'root'
})
export class RegleService {

    private httpClient = inject(HttpClient);

    getAll(): Observable<Regle[]> {
        return this.httpClient.get<{ regles: Regle[] }>(URL).pipe(map(({ regles }) => regles));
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
