import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../Services/auth.service';

// Le cadre des pages réservées aux comptes connectés : le menu, puis la page.
@Component({
    selector: 'app-menu',
    imports: [RouterLink, RouterLinkActive, RouterOutlet],
    templateUrl: './menu.component.html',
    styleUrl: './menu.component.scss'
})
export class MenuComponent {

    private authService = inject(AuthService);
    private router = inject(Router);

    readonly links = [
        { path: '/infos', label: 'Infos serveur' },
        { path: '/lumos', label: 'Lumos' }
    ];

    logout() {
        this.authService.logout();
        this.router.navigateByUrl('/login');
    }
}
