import { PriseRunning } from '../../Models/prise.model';
import { durationText } from '../durees';
import { MEASURES } from '../regles/airs';

// « 40 min », « 3 jours » : au-delà de deux jours, les minutes n'apprennent plus rien.
function sinceText(minutes: number): string {
    if (minutes < 1) return "moins d'une minute";
    // Espaces insécables : le nombre et son unité ne se séparent pas en fin de ligne.
    return (minutes < 2 * 1440 ? durationText(minutes) : `${Math.floor(minutes / 1440)} jours`).replaceAll(' ', '\u00a0');
}

// « Chambre » devient « chambre » au milieu d'une phrase, mais « WC » reste « WC ».
const inSentence = (room: string) => room.replace(/^\p{Lu}(?!\p{Lu})/u, first => first.toLocaleLowerCase('fr'));

function causeText({ by, measure, room, isPaused }: PriseRunning): string {
    if (by === 'hand') return 'À la main';
    if (by === 'voice') return 'À la voix';
    if (isPaused) return 'Lancée par une règle, en pause';
    if (measure === null) return 'Lancée par une règle';
    const { label } = MEASURES[measure];
    return label[0].toUpperCase() + label.slice(1) + (room ? `, ${inSentence(room)}` : '');
}

// Pourquoi une prise tourne et depuis quand : « Trop humide, chambre, depuis 40 min ».
export function whyText(running: PriseRunning): string {
    return causeText(running) + (running.minutes === null ? '' : `, depuis ${sinceText(running.minutes)}`);
}
