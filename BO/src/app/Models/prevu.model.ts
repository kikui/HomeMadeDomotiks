import { Target } from './regle.model';

// Ce que la maison fera seule, à l'heure de la maison : day « AAAA-MM-JJ », time « HH:MM ».
interface Planned {
    day: string;
    time: string;
    // late : l'heure est passée, elle réessaie.
    state: 'planned' | 'late';
}

export type PrevuEvent =
    // moment : l'heure telle qu'elle est réglée, « 23:00 » ou « sunset+15 ».
    | Planned & { kind: 'horaire'; action: 'ambiance' | 'robot'; ambiance: string | null; moment: string }
    // L'une des deux est null.
    | Planned & { kind: 'minuterie'; lamp: Target | null; room: string | null }
    | Planned & { kind: 'pause'; room: string }
    // time : la première lueur, ou until s'il monte déjà (rising). until : l'heure du réveil. skipped : jour sauté.
    | Omit<Planned, 'state'> & { kind: 'reveil'; state: 'planned' | 'late' | 'rising' | 'skipped'; lamp: Target; brightness: number; until: string };

// D'ici demain soir, dans l'ordre. isAway : horaires et réveils suspendus, donc absents d'events.
export interface Prevu {
    today: string;
    isAway: boolean;
    events: PrevuEvent[];
}
