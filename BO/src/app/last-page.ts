import { Router } from '@angular/router';

const FIRST_PAGE = '/infos';

// Une page du menu, pas la connexion ni une adresse inconnue.
function isPage(router: Router, url: string): boolean {
    const path = url.split(/[?#]/)[0];
    return router.config.some(route => route.children?.some(page => '/' + page.path === path));
}

export function saveLastPage(router: Router, url: string) {
    if (isPage(router, url)) localStorage.setItem('lastPage', url);
}

// La page à l'ouverture de l'application : la dernière vue sur cet appareil. Une page retirée depuis ramènerait sans fin
// à la connexion, puis à elle-même : on vérifie donc qu'elle existe encore.
export function homePage(router: Router): string {
    const url = localStorage.getItem('lastPage') ?? '';
    return isPage(router, url) ? url : FIRST_PAGE;
}
