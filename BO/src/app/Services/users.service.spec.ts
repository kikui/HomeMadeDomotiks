import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { User } from '../Models/user.model';
import { UsersService } from './users.service';

describe('UsersService', () => {
    it("rend la liste contenue dans la réponse de l'API", () => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
        const users: User[] = [{ id: '1', email: 'membre@exemple.test', pseudo: 'membre', isAdmin: false }];
        let received: User[] | undefined;

        TestBed.inject(UsersService).getAllUser().subscribe(list => received = list);
        TestBed.inject(HttpTestingController).expectOne('/api/v1/user/all').flush({ users });

        expect(received).toEqual(users);
    });
});
