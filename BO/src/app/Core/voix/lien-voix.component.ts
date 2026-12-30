import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { VoixService } from '../../Services/voix.service';

// Mène à la page « Ma voix ». Rien tant que le serveur n'a pas la commande vocale.
@Component({
    selector: 'app-lien-voix',
    imports: [RouterLink],
    template: `
        @if (voix()?.isInstalled) {
            <a routerLink="/voix">{{ isLearned() ? 'Ma voix' : 'Apprendre ma voix' }}</a>
        }
    `,
    styles: `
        a {
            display: inline-flex;
            align-items: center;
            min-height: 44px;
            color: var(--accent);
        }
    `
})
export class LienVoixComponent {

    private voixService = inject(VoixService);
    readonly voix = this.voixService.state;
    readonly isLearned = this.voixService.isLearned;
}
