import { Prevu, PrevuEvent } from '../../Models/prevu.model';
import { Target } from '../../Models/regle.model';
import { atText, parseSun } from './moments';
import { dayText } from './reveils';

export interface PrevuLine {
    time: string;
    text: string;
    // Ce qu'il faut savoir de plus, ou rien.
    how: string;
    isLate: boolean;
    isSkipped: boolean;
}

export interface PrevuDay {
    day: string;
    name: string;
    lines: PrevuLine[];
}

export interface Names {
    lamp: (lamp: Target) => string;
    ambiance: (id: string | null) => string;
}

function describe(event: PrevuEvent, names: Names): { text: string; how: string } {
    const isLate = event.state === 'late';
    switch (event.kind) {
        case 'horaire':
            return {
                text: event.action === 'robot' ? 'Robot aspirateur' : `Ambiance «\u00a0${names.ambiance(event.ambiance)}\u00a0»`,
                how: isLate ? 'En retard : nouvel essai toutes les 30 secondes, pendant 10 minutes.' : parseSun(event.moment) ? atText(event.moment) : ''
            };
        case 'reveil': {
            const lamp = names.lamp(event.lamp);
            const goal = `${event.brightness} % à ${event.until}`;
            if (event.state === 'rising') return { text: `Réveil en lumière : ${lamp}`, how: `La lumière monte en ce moment, jusqu'à ${goal}.` };
            return {
                text: `Réveil en lumière : ${lamp}`,
                how: event.state === 'skipped' ? `Sauté : pas de réveil à ${event.until} ce jour-là.`
                    : isLate ? `En retard : la carte ne répond pas. Il commencera à son retour, jusqu'à 10 minutes après ${event.until}.`
                    : `La lumière commence à monter, jusqu'à ${goal}.`
            };
        }
        case 'minuterie':
            return {
                text: event.lamp ? `Éteindre : ${names.lamp(event.lamp)}` : `Éteindre toute la pièce : ${event.room}`,
                how: isLate ? "En retard : une carte ne répond pas. S'éteindra à son retour, dans les 10 minutes." : 'Minuterie'
            };
        case 'pause':
            return { text: `Fin de la pause des règles : ${event.room}`, how: '' };
    }
}

// Une liste par jour, dans l'ordre reçu. Le jour vient du serveur : le téléphone peut être dans un autre fuseau.
export function groupPrevu({ today, events }: Prevu, names: Names): PrevuDay[] {
    const days: PrevuDay[] = [];
    for (const event of events) {
        if (days.at(-1)?.day !== event.day) {
            // Hier : en retard, juste après minuit.
            const name = event.day === today ? "Aujourd'hui" : event.day > today ? `Demain, ${dayText(event.day)}` : 'Hier';
            days.push({ day: event.day, name, lines: [] });
        }
        days.at(-1)!.lines.push({ time: event.time, ...describe(event, names), isLate: event.state === 'late', isSkipped: event.state === 'skipped' });
    }
    return days;
}
