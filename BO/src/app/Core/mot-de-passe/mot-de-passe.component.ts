import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { catchError, EMPTY } from 'rxjs';
import { MIN_PASSWORD, User } from '../../Models/user.model';
import { AuthService } from '../../Services/auth.service';
import { UsersService } from '../../Services/users.service';
import { Action } from '../action';

// Changer son propre mot de passe, pour tout compte connecté.
@Component({
    selector: 'app-mot-de-passe',
    imports: [MatButtonModule, RouterLink],
    templateUrl: './mot-de-passe.component.html',
    styleUrls: ['../ambiances/ambiances.component.scss', '../comptes/comptes.component.scss']
})
export class MotDePasseComponent {

    private usersService = inject(UsersService);
    private authService = inject(AuthService);
    private readonly action = new Action(inject(DestroyRef), () => { });

    readonly minPassword = MIN_PASSWORD;
    // Seulement pour dire de quel compte il s'agit : sans réponse, la page marche quand même.
    readonly user = signal<User | null>(null);
    readonly current = signal('');
    readonly password = signal('');
    readonly shows = signal(false);
    readonly done = this.action.done;
    readonly error = this.action.error;
    readonly canSave = computed(() => !this.action.busy() && this.current() !== '' && this.password().length >= MIN_PASSWORD);

    constructor() {
        this.usersService.getMine().pipe(catchError(() => EMPTY), takeUntilDestroyed()).subscribe(user => this.user.set(user));
    }

    save() {
        // Lu maintenant : une connexion automatique a pu changer le jeton depuis l'ouverture de la page.
        const id = this.authService.userId();
        if (!id || !this.canSave()) return;
        this.action.run(this.usersService.setPassword(id, this.password(), this.current()), () => {
            this.current.set('');
            this.password.set('');
            this.done.set('Votre mot de passe est changé. Vos autres appareils devront se reconnecter.');
        });
    }
}
