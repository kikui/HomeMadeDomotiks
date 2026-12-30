import { Target } from './regle.model';

// Ce que la maison fera seule, à l'heure de la maison : day « AAAA-MM-JJ », time « HH:MM ».
interface Planned {
    day: string;
    time: string;
    // late : l'heure est passée, elle réessaie.
    state: 'planned' | 'late';
}

// Un horaire ou un réveil : on, son jour réglé (« AAAA-MM-JJ »), à rendre avec id pour le sauter ce jour-là ou le rétablir. skipped : sauté.
type Skippable<State> = Omit<Planned, 'state'> & { id: string; on: string; state: Planned['state'] | 'skipped' | State };

export type PrevuEvent =
    // moment : l'heure telle qu'elle est réglée, « 23:00 » ou « sunset+15 ».
    | Skippable<never> & { kind: 'horaire'; action: 'ambiance' | 'robot'; ambiance: string | null; moment: string }
    // Une seule n'est pas null.
    | Planned & { kind: 'minuterie'; lamp: Target | null; room: string | null; plug: Target | null }
    | Planned & { kind: 'pause'; room: string }
    // time : la première lueur, ou until s'il monte déjà (rising). until : l'heure du réveil.
    | Skippable<'rising'> & { kind: 'reveil'; lamp: Target; brightness: number; until: string };

// D'ici demain soir, dans l'ordre. isAway : horaires et réveils suspendus, donc absents d'events.
export interface Prevu {
    today: string;
    isAway: boolean;
    events: PrevuEvent[];
}
