import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable, tap } from 'rxjs';
import { API_URL } from '../api';
import { replaceToken } from '../Models/token.model';
import { NewUser, User } from '../Models/user.model';

@Injectable({
    providedIn: 'root'
})
export class UsersService {

    private httpClient = inject(HttpClient);

    getAllUser(): Observable<User[]> {
        return this.httpClient.get<{ users: User[] }>(API_URL + '/user/all').pipe(map(({ users }) => users));
    }

    // Le compte connecté.
    getMine(): Observable<User> {
        return this.httpClient.get<User>(API_URL + '/user/me');
    }

    create(user: NewUser): Observable<User> {
        return this.httpClient.post<User>(API_URL + '/user/create', user);
    }

    // current : le mot de passe actuel, demandé pour le sien. L'API refuse ensuite tous les jetons de ce compte ; pour le sien,
    // elle en rend un neuf à cet appareil.
    setPassword(id: string, password: string, current?: string): Observable<unknown> {
        return this.httpClient.put<{ token: string | null }>(`${API_URL}/user/${id}/password`, { password, current }).pipe(
            tap(({ token }) => { if (token) replaceToken(token); })
        );
    }

    remove(id: string): Observable<void> {
        return this.httpClient.delete<void>(`${API_URL}/user/${id}`);
    }
}
