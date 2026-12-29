import { History, MeasureName, Measures } from '../../Models/capteur.model';

export const LABELS: Record<MeasureName, string> = { temperature: 'Température', humidity: 'Humidité', presence: 'Présence' };

const DEGREES = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// Une mesure en toutes lettres ; « — » quand le capteur ne répond pas.
export function formatMeasure(name: MeasureName, measures: Measures): string {
    const value = measures[name];
    if (value === null || value === undefined) return '—';
    if (typeof value === 'boolean') return value ? 'Quelqu\'un' : 'Personne';
    return name === 'temperature' ? `${DEGREES.format(value)} °C` : `${Math.round(value)} %`;
}

// Temps écoulé : « 12 min », « 3 h », « 2 j ».
export function formatSince(ms: number): string {
    const minutes = Math.max(1, Math.floor(ms / 60_000));
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    return hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} j`;
}

const HOUR = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });

export const formatTime = (at: Date, withDay: boolean) => (withDay ? `${DAY.format(at)} ` : '') + HOUR.format(at);

// Les repères de l'axe du temps, à l'heure de l'appareil : chaque minuit, ou toutes les 6 h sur une journée. x en %.
export function timeTicks(from: number, to: number): { x: number; label: string }[] {
    const byDay = to - from > 2 * 86_400_000;
    const tick = new Date(from);
    tick.setHours(0, 0, 0, 0);
    const ticks = [];
    while (tick.getTime() <= to) {
        const x = (tick.getTime() - from) / (to - from) * 100;
        // Trop près d'un bord, le texte serait coupé.
        if (x > 4 && x < 96) ticks.push({ x, label: byDay ? DAY.format(tick) : `${tick.getHours()} h` });
        // Par la date et pas par une durée : un jour de changement d'heure n'a pas 24 h.
        if (byDay) tick.setDate(tick.getDate() + 1);
        else tick.setHours(tick.getHours() + 6);
    }
    return ticks;
}

// Une échelle ronde, de 3 à 5 repères, assez large pour qu'un dixième de degré ne ressemble pas à une montagne.
export function valueTicks(values: number[], minSpan: number): number[] {
    let min = Math.min(...values);
    let max = Math.max(...values);
    const missing = minSpan - (max - min);
    if (missing > 0) {
        min -= missing / 2;
        max += missing / 2;
    }
    const step = [1, 2, 5, 10, 20, 25, 50].find(s => (max - min) / s <= 3) ?? 50;
    const ticks = [];
    for (let tick = Math.floor(min / step) * step; ; tick += step) {
        ticks.push(tick);
        if (tick >= max) return ticks;
    }
}

export interface Place { index: number; x: number }

// Où tombe chaque point sur l'axe du temps, en % : au milieu de sa durée, sans dépasser maintenant.
export function places({ from, to, stepMinutes, points }: History): Place[] {
    const start = Date.parse(from);
    const end = Date.parse(to);
    return points.map(({ at }, index) => {
        const middle = Math.min(Date.parse(at) + stepMinutes * 30_000, end);
        return { index, x: Math.max(0, (middle - start) / (end - start) * 100) };
    });
}

// Les suites de points sans trou : une carte muette ou un capteur en panne coupe la courbe.
export function runs(history: History, isIn: (index: number) => boolean): Place[][] {
    const step = history.stepMinutes * 60_000;
    const all: Place[][] = [];
    let previous = -Infinity;
    for (const place of places(history)) {
        const at = Date.parse(history.points[place.index].at);
        if (!isIn(place.index)) {
            previous = -Infinity;
            continue;
        }
        if (at - previous > step) all.push([]);
        all.at(-1)!.push(place);
        previous = at;
    }
    return all;
}
