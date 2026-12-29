import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, timeout } from 'rxjs';

// Sur un téléphone qui change de réseau, un appel peut rester sans réponse ni erreur.
export const TIMEOUT_MS = 5000;

// Un refus de l'appareil lui-même, avant ou sans l'API : son message se montre tel quel.
export class Refusal extends Error { }

// Un geste de l'utilisateur envoyé à l'API, et ce qu'il a donné, à montrer dans la page.
export class Action {

    readonly done = signal('');
    readonly error = signal('');
    // Un appel est en cours : un double appui ne compte que pour un.
    readonly busy = signal(false);

    // onGone : ce qu'on voulait changer n'existe plus, supprimé depuis un autre appareil ; la liste est à relire.
    constructor(private destroyRef: DestroyRef, private onGone: () => void) { }

    clear() {
        this.done.set('');
        this.error.set('');
    }

    run<T>(request: Observable<T>, next: (result: T) => void, timeoutMs = TIMEOUT_MS) {
        if (this.busy()) return;
        this.busy.set(true);
        this.clear();
        request.pipe(timeout(timeoutMs), takeUntilDestroyed(this.destroyRef)).subscribe({
            next: result => {
                this.busy.set(false);
                next(result);
            },
            error: (err: HttpErrorResponse | Refusal) => {
                this.busy.set(false);
                if (err instanceof Refusal) return this.error.set(err.message);
                // Un refus de l'API (4xx) dit pourquoi ; le reste est une panne.
                const refused = err.status >= 400 && err.status < 500;
                this.error.set(refused && err.error?.message || "L'API ne répond pas, réessayez dans un instant.");
                if (err.status === 404) this.onGone();
            }
        });
    }
}
