import { Soleil } from '../../Models/soleil.model';

// Un moment du jour, tel que l'API l'écrit : « 23:00 », ou « sunset+15 » (minutes après le coucher du soleil).
export type SunEvent = 'sunset' | 'sunrise';
export const SUN_EVENTS: { event: SunEvent; name: string }[] = [
    { event: 'sunset', name: 'Coucher du soleil' },
    { event: 'sunrise', name: 'Lever du soleil' }
];
const DAY_MINUTES = 24 * 60;

export function parseSun(time: string): { event: SunEvent; offset: number } | null {
    const [, event, offset = '0'] = /^(sunset|sunrise)([+-]\d+)?$/.exec(time) ?? [];
    return event ? { event: event as SunEvent, offset: Number(offset) } : null;
}

export const writeSun = (event: SunEvent, offset: number) => event + (offset > 0 ? `+${offset}` : offset || '');

// « 15 min après », « 1 h 30 avant » ; à l'instant même : vide.
export function offsetText(offset: number): string {
    if (offset === 0) return '';
    const minutes = Math.abs(offset);
    const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
    const duration = hours === 0 ? `${rest} min` : `${hours} h${rest ? ` ${String(rest).padStart(2, '0')}` : ''}`;
    return `${duration} ${offset > 0 ? 'après' : 'avant'}`;
}

const SUN_NAMES = { sunset: 'coucher du soleil', sunrise: 'lever du soleil' };

// « à 23:00 », « au coucher du soleil », « 15 min après le coucher du soleil ».
export function atText(time: string): string {
    const sun = parseSun(time);
    if (!sun) return `à ${time}`;
    return sun.offset ? `${offsetText(sun.offset)} le ${SUN_NAMES[sun.event]}` : `au ${SUN_NAMES[sun.event]}`;
}

// « de 18:00 à 08:00 », « du coucher du soleil à 30 min avant le lever du soleil ».
export function rangeText(from: string, to: string): string {
    const [start, end] = [parseSun(from), parseSun(to)];
    return (start && !start.offset ? `du ${SUN_NAMES[start.event]}` : `de ${start ? atText(from) : from}`)
        + ` ${end?.offset ? 'à ' : ''}${atText(to)}`;
}

// L'heure qu'il sera aujourd'hui, « 17:36 » ; null : la position de la maison n'est pas réglée.
export function todayTime(time: string, soleil: Soleil | null): string | null {
    const sun = parseSun(time);
    if (!sun) return time;
    const at = soleil?.[sun.event];
    if (!at) return null;
    const minute = (Number(at.slice(0, 2)) * 60 + Number(at.slice(3)) + sun.offset + DAY_MINUTES) % DAY_MINUTES;
    return [Math.floor(minute / 60), minute % 60].map(part => String(part).padStart(2, '0')).join(':');
}
