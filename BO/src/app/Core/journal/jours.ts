import { JournalEvent } from '../../Models/journal.model';

export interface Day {
    // Le jour dans l'année, pour reconnaître la case d'une relecture à l'autre.
    key: string;
    name: string;
    events: JournalEvent[];
}

const dayName = (date: Date) => date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const capitalized = (text: string) => text[0].toUpperCase() + text.slice(1);

// Une case par jour, dans l'ordre reçu.
export function groupByDay(events: JournalEvent[], now = new Date()): Day[] {
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const special = new Map([[now.toDateString(), "Aujourd'hui"], [yesterday.toDateString(), 'Hier']]);
    const days = new Map<string, Day>();
    for (const event of events) {
        const date = new Date(event.at);
        const key = date.toDateString();
        if (!days.has(key)) days.set(key, { key, name: special.get(key) ?? capitalized(dayName(date)), events: [] });
        days.get(key)!.events.push(event);
    }
    return [...days.values()];
}
