import { Reveil } from '../../Models/reveil.model';

const DAY_MINUTES = 24 * 60;

// L'heure où la lampe commence à monter, parfois la veille : « 23:40 » pour 00:10, 30 minutes avant.
export function startOf({ time, minutes }: Pick<Reveil, 'time' | 'minutes'>): string {
    const start = (Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) - minutes + DAY_MINUTES) % DAY_MINUTES;
    return [Math.floor(start / 60), start % 60].map(part => String(part).padStart(2, '0')).join(':');
}

// « jeudi 31 janvier » ; « AAAA-MM-JJ » est déjà un jour de la maison, le fuseau du téléphone n'y change rien.
export const dayText = (day: string) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });

// « jeudi 31 janvier et vendredi 1 février »
export const dayList = (days: string[]) => new Intl.ListFormat('fr').format(days.map(dayText));
