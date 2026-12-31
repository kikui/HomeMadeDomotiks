import { inject, Injectable } from '@angular/core';
import { nameOf } from '../Core/capteurs/alertes.component';
import { Alerte } from '../Models/alerte.model';
import { ParoleService } from './parole.service';

const KEY = 'knownAlerts';
// Une alerte peut se cacher puis reprendre (carte muette) : garder aussi les dernières parties.
const KEPT = 100;
// Les alertes se relisent toutes les 10 s. Au-delà de ce trou (page cachée, panne), on ne sait plus si une alerte vient d'arriver.
const RECENT_MS = 60_000;
// À l'heure de l'appareil : [22 h, 7 h[.
const NIGHT = { from: 22, to: 7 };
// Une carte débranchée en fait arriver plusieurs à la fois.
const MAX_TOLD = 3;

const keyOf = ({ card, id, kind, since }: Alerte) => `${card}/${id}/${kind}/${since}`;

function isNight(): boolean {
    const hour = new Date().getHours();
    return hour >= NIGHT.from || hour < NIGHT.to;
}

function toText(alertes: Alerte[]): string {
    const others = alertes.length - MAX_TOLD;
    return [
        alertes.length > 1 ? `${alertes.length} nouvelles alertes.` : 'Nouvelle alerte.',
        ...alertes.slice(0, MAX_TOLD).map(alerte => `${nameOf(alerte)} : ${alerte.label}${alerte.detail ? ` (${alerte.detail})` : ''}.`),
        others > 0 ? `Et ${others} ${others > 1 ? 'autres' : 'autre'}.` : ''
    ].join(' ');
}

// Dit une alerte qui vient d'arriver, une seule fois sur cet appareil. Une alerte tue (la nuit, réglage coupé, déjà là à l'ouverture) ne se dit pas plus tard.
@Injectable({
    providedIn: 'root'
})
export class AnnonceService {

    private parole = inject(ParoleService);
    private readAt = -Infinity;

    // À chaque relecture des alertes.
    hear(alertes: Alerte[]) {
        const isRecent = Date.now() - this.readAt < RECENT_MS;
        this.readAt = Date.now();
        // Relu à chaque fois : un autre onglet a pu la dire.
        const known: string[] = JSON.parse(localStorage.getItem(KEY) ?? '[]');
        const fresh = alertes.filter(alerte => !known.includes(keyOf(alerte)));
        if (fresh.length === 0) return;
        // Un micro écoute : la prochaine relecture la dira.
        if (isRecent && !isNight() && !this.parole.tell(toText(fresh))) return;
        localStorage.setItem(KEY, JSON.stringify([...known, ...fresh.map(keyOf)].slice(-KEPT)));
    }
}
