// Un fichier de réglages. La page n'en lit que la date : c'est l'API qui le vérifie.
export interface Reglages {
    type: string;
    version: number;
    savedAt: string;
}

// Combien d'éléments ne bougent pas, sont changés, ajoutés, supprimés.
export interface Change {
    same: number;
    changed: number;
    added: number;
    removed: number;
}

export type Part = 'ambiances' | 'regles' | 'air' | 'horaires' | 'reveils' | 'seuils' | 'absence' | 'porte' | 'prises' | 'passages';
export type Changes = Record<Part, Change>;

// before : les réglages d'avant, pour y revenir.
export interface Restored {
    changes: Changes;
    before: Reglages;
}
