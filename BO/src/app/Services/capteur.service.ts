import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_URL } from '../api';
import { Capteur, History, Period } from '../Models/capteur.model';

@Injectable({
    providedIn: 'root'
})
export class CapteurService {

    private httpClient = inject(HttpClient);

    getAll(): Observable<Capteur[]> {
        return this.httpClient.get<{ capteurs: Capteur[] }>(API_URL + '/capteurs').pipe(map(({ capteurs }) => capteurs));
    }

    // sensor : « carte/capteur ».
    getHistory(sensor: string, period: Period): Observable<History> {
        return this.httpClient.get<History>(`${API_URL}/capteurs/${sensor}/history`, { params: { period } });
    }
}
