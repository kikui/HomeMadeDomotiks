import { Target } from './regle.model';

// Une lampe qui monte doucement jusqu'à l'heure réglée, certains jours ; arrêtée dès que quelqu'un y touche, jamais pendant une absence.
export interface Reveil {
    id: string;
    lamp: Target;
    // L'intensité à l'heure réglée, en %, de 1 à 100.
    brightness: number;
    // La durée de la montée, avant l'heure réglée.
    minutes: number;
    // « HH:MM », heure de la maison.
    time: string;
    // 1 : lundi … 7 : dimanche.
    days: number[];
    // « AAAA-MM-JJ » : une seule fois, demandé à la voix ; null : chaque semaine.
    date: string | null;
    // Les jours sautés à venir, « AAAA-MM-JJ » (« pas de réveil demain »).
    skipped: string[];
    isEnabled: boolean;
    // Elle monte en ce moment.
    isRising: boolean;
    // Le dernier réveil ; note : pourquoi il n'est pas allé au bout, sans panne ; problem : une panne.
    last: { at: string; note: string | null; problem: string | null } | null;
}

// Ce qui se règle. Sans skipped, les jours sautés le restent.
export type ReveilSettings = Omit<Reveil, 'id' | 'date' | 'skipped' | 'isRising' | 'last'> & { skipped?: string[] };

// Ce qu'une phrase demande, à rendre tel quel pour le confirmer. date : « AAAA-MM-JJ ».
export type ReveilProposal = { action: 'set'; lamp: Target; date: string; time: string } | { action: 'cancel'; date: string };
