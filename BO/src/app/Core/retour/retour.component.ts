import { Component, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { RetourService } from '../../Services/retour.service';

// Au retour d'absence, ce qui s'est passé, au-dessus de la page ouverte. La phrase vient de l'API : la même qu'à la voix.
@Component({
    selector: 'app-retour',
    imports: [RouterLink],
    template: `
        @if (shown(); as retour) {
            <section aria-labelledby="retour">
                <h2 id="retour">En votre absence</h2>
                <p>{{ retour.text }}</p>
                <a routerLink="/journal">Voir le journal</a>
                <button type="button" aria-label="Fermer le résumé de l'absence" (click)="close()">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
                </button>
            </section>
        }
    `,
    styleUrl: './retour.component.scss'
})
export class RetourComponent {

    private retourService = inject(RetourService);

    readonly shown = this.retourService.shown;

    constructor() {
        this.retourService.watch().pipe(takeUntilDestroyed()).subscribe();
    }

    close() {
        this.retourService.close();
    }
}
