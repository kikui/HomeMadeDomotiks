import { Component, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AlerteService } from '../../Services/alerte.service';
import { AnnonceService } from '../../Services/annonce.service';
import { AuthService } from '../../Services/auth.service';
import { VoixService } from '../../Services/voix.service';
import { RetourComponent } from '../retour/retour.component';
import { ParlerComponent } from '../voix/parler.component';

// Le cadre des pages réservées aux comptes connectés : le menu, « Parler », le résumé au retour d'absence, puis la page.
@Component({
    selector: 'app-menu',
    imports: [ParlerComponent, RetourComponent, RouterLink, RouterLinkActive, RouterOutlet],
    templateUrl: './menu.component.html',
    styleUrl: './menu.component.scss',
    host: { '[class.talks]': 'canSpeak()' }
})
export class MenuComponent {

    private authService = inject(AuthService);
    private router = inject(Router);
    private alerteService = inject(AlerteService);

    readonly canSpeak = inject(VoixService).canSpeak;

    // Sur l'onglet de la page qui les explique, quelle que soit la page ouverte.
    readonly alertCounts = computed((): Record<string, number> => ({
        '/lumos': this.alerteService.lumos().length, '/capteurs': this.alerteService.sensors().length,
        '/robot': this.alerteService.robot().length, '/porte': this.alerteService.door().length
    }));

    // Connecté sans mot de passe : se déconnecter reconnecterait aussitôt.
    readonly canLogout = computed(() => !this.authService.allowed() && !this.authService.isAuto());

    // icon : le tracé du pictogramme, au trait, dans une case de 24 sur 24.
    readonly links = [
        {
            path: '/lumos', label: 'Lumos',
            icon: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2v.1h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z'
        },
        {
            path: '/ambiances', label: 'Ambiances',
            icon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5zM17 3v4M15 5h4'
        },
        {
            path: '/capteurs', label: 'Capteurs',
            icon: 'M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0zM12 9v8M17 5h3M17 9h3'
        },
        {
            path: '/regles', label: 'Règles',
            icon: 'M13 3 5 13.5h6L10 21l8-10.5h-6z'
        },
        {
            path: '/robot', label: 'Robot',
            icon: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7.5a2 2 0 1 0 0 4a2 2 0 0 0 0-4zM5 16.5h14'
        }
    ];
    // Dans l'en-tête : la barre du téléphone n'a de place que pour cinq onglets.
    readonly asides = [
        {
            path: '/porte', label: 'Porte',
            icon: 'M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M3 21h18M14.5 12h.01'
        },
        {
            path: '/infos', label: 'Infos',
            icon: 'M5 4h14a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM5 13h14a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1zM8 7.5h.01M8 16.5h.01'
        }
    ];

    constructor() {
        const annonces = inject(AnnonceService);
        this.alerteService.watch().pipe(takeUntilDestroyed()).subscribe(({ alertes }) => annonces.hear(alertes));
    }

    logout() {
        this.authService.logout();
        this.router.navigateByUrl('/login');
    }
}
