import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_URL } from '../api';
import { User } from '../Models/user.model';

@Injectable({
    providedIn: 'root'
})
export class UsersService {

    private httpClient = inject(HttpClient);

    getAllUser(): Observable<User[]> {
        return this.httpClient.get<{ users: User[] }>(API_URL + '/user/all').pipe(map(({ users }) => users));
    }
}
