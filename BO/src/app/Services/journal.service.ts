import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import { Journal } from '../Models/journal.model';

@Injectable({
    providedIn: 'root'
})
export class JournalService {

    private httpClient = inject(HttpClient);

    get(limit: number, onlyFailed: boolean): Observable<Journal> {
        return this.httpClient.get<Journal>(API_URL + '/journal', { params: { limit, ...(onlyFailed && { failed: 1 }) } });
    }
}
