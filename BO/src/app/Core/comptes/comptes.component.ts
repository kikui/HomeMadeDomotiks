import { DOCUMENT } from '@angular/common';
import { Component, computed, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { catchError, EMPTY, fromEvent, merge, startWith, Subject, switchMap, timeout } from 'rxjs';
import { User } from '../../Models/user.model';
import { AuthService } from '../../Services/auth.service';
import { UsersService } from '../../Services/users.service';
import { Action, TIMEOUT_MS } from '../action';

// Comme l'API, qui refuse un mot de passe plus court.
const MIN_PASSWORD = 8;

interface Draft {
    // null : un nouveau compte ; sinon celui dont on change le mot de passe.
    user: User | null;
    email: string;
    pseudo: string;
    password: string;
    // Le mot de passe actuel, demandé seulement pour changer le sien.
    current: string;
}

@Component({
    selector: 'app-comptes',
    imports: [MatButtonModule],
    templateUrl: './comptes.component.html',
    styleUrls: ['../ambiances/ambiances.component.scss', './comptes.component.scss']
})
export class ComptesComponent {

    private usersService = inject(UsersService);
    private document = inject(DOCUMENT);
    private host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly myId = inject(AuthService).userId();
    private readonly refresh = new Subject<void>();
    private readonly action = new Action(inject(DestroyRef), () => {
        this.draft.set(null);
        this.removing.set(null);
        this.refresh.next();
    });

    readonly minPassword = MIN_PASSWORD;
    readonly users = signal<User[] | null>(null);
    readonly failed = signal(false);
    readonly done = this.action.done;
    readonly error = this.action.error;
    readonly busy = this.action.busy;
    readonly draft = signal<Draft | null>(null);
    readonly shows = signal(false);
    // Le compte dont la suppression attend une confirmation.
    readonly removing = signal<string | null>(null);
    readonly canSave = computed(() => {
        const draft = this.draft();
        if (!draft || this.busy() || draft.password.length < MIN_PASSWORD) return false;
        return draft.user ? !this.isMine(draft.user) || draft.current !== '' : draft.email.trim() !== '' && draft.pseudo.trim() !== '';
    });

    constructor() {
        merge(fromEvent(this.document, 'visibilitychange'), this.refresh).pipe(
            startWith(null),
            switchMap(() => this.document.hidden ? EMPTY : this.usersService.getAllUser().pipe(
                timeout(TIMEOUT_MS),
                catchError(() => {
                    this.failed.set(true);
                    return EMPTY;
                })
            )),
            takeUntilDestroyed()
        ).subscribe(users => {
            this.users.set(users);
            this.failed.set(false);
        });
    }

    retry() {
        this.refresh.next();
    }

    isMine(user: User): boolean {
        return user.id === this.myId;
    }

    // Le mot de passe d'un autre administrateur n'appartient qu'à lui : l'API le refuse aussi.
    canChangePassword(user: User): boolean {
        return this.isMine(user) || !user.isAdmin;
    }

    // user : changer son mot de passe ; sans lui, un nouveau compte.
    open(user: User | null = null) {
        this.action.clear();
        this.removing.set(null);
        this.shows.set(false);
        this.draft.set({ user, email: '', pseudo: '', password: '', current: '' });
        // Le formulaire remplace la liste : revenir en haut de la page, où il commence.
        this.host.nativeElement.scrollIntoView?.();
    }

    close() {
        this.draft.set(null);
        this.error.set('');
    }

    change(changes: Partial<Draft>) {
        this.draft.update(draft => draft && { ...draft, ...changes });
    }

    save() {
        const draft = this.draft();
        if (!draft || !this.canSave()) return;
        const { user, password, current } = draft;
        if (!user) {
            const { email, pseudo } = draft;
            this.action.run(this.usersService.create({ email: email.trim(), pseudo: pseudo.trim(), password }), created =>
                this.finish(`Le compte de ${created.pseudo} est créé.`));
        } else if (this.isMine(user)) {
            this.action.run(this.usersService.setPassword(user.id, password, current), () =>
                this.finish('Votre mot de passe est changé. Vos autres appareils devront se reconnecter.'));
        } else {
            this.action.run(this.usersService.setPassword(user.id, password), () =>
                this.finish(`Le mot de passe de ${user.pseudo} est changé. Ses appareils devront se reconnecter.`));
        }
    }

    askRemoval(user: User) {
        this.action.clear();
        this.removing.set(user.id);
    }

    remove(user: User) {
        this.action.run(this.usersService.remove(user.id), () => this.finish(`Le compte de ${user.pseudo} est supprimé.`));
    }

    private finish(message: string) {
        this.draft.set(null);
        this.removing.set(null);
        this.done.set(message);
        this.refresh.next();
    }
}
