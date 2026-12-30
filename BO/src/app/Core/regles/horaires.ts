import { Ambiance } from '../../Models/ambiance.model';
import { Horaire } from '../../Models/horaire.model';
import { atText } from './moments';

// Dans l'ordre de l'API : 1 est lundi.
export const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']
    .map((name, index) => ({ day: index + 1, name }));

export function daysText(days: number[]): string {
    const key = [...days].sort().join('');
    if (key === '1234567') return 'Tous les jours';
    if (key === '12345') return 'Du lundi au vendredi';
    if (key === '67') return 'Le samedi et le dimanche';
    const names = DAYS.filter(({ day }) => days.includes(day)).map(({ name }) => name);
    return 'Le ' + (names.length > 1 ? `${names.slice(0, -1).join(', ')} et ${names.at(-1)}` : names[0]);
}

export const horaireTitle = ({ action, ambiance, time }: Pick<Horaire, 'action' | 'ambiance' | 'time'>, ambiances: Ambiance[]) => {
    const name = action === 'robot' ? 'Robot aspirateur' : ambiances.find(({ id }) => id === ambiance)?.name ?? 'Ambiance supprimée';
    return `${name} ${atText(time)}`;
};
