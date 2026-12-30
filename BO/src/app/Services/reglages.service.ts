import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { Changes, Reglages, Restored } from '../Models/reglages.model';
import { API_URL } from '../api';

const URL = `${API_URL}/reglages`;

@Injectable({ providedIn: 'root' })
export class ReglagesService {

    private http = inject(HttpClient);

    get(): Observable<Reglages> {
        return this.http.get<Reglages>(URL);
    }

    // Ce qui changerait, sans rien changer.
    look(file: unknown): Observable<Changes> {
        return this.http.post<{ changes: Changes }>(`${URL}/apercu`, file).pipe(map(({ changes }) => changes));
    }

    restore(file: unknown): Observable<Restored> {
        return this.http.put<Restored>(URL, file);
    }
}
