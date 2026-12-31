import { Change, Changes, Part } from '../../Models/reglages.model';

export interface Line {
    label: string;
    text: string;
}

// Dans l'ordre de la page. e : l'accord au féminin.
const PARTS: { part: Part, label: string, e: string }[] = [
    { part: 'ambiances', label: 'Ambiances', e: 'e' },
    { part: 'regles', label: 'Règles de présence', e: 'e' },
    { part: 'air', label: 'Règles des prises', e: 'e' },
    { part: 'horaires', label: 'Horaires', e: '' },
    { part: 'reveils', label: 'Réveils', e: '' },
    { part: 'seuils', label: 'Seuils des pièces', e: '' }
];
// Un seul réglage chacun : rien à compter.
const SINGLES: { part: Part, label: string }[] = [
    { part: 'absence', label: 'Mode absence' },
    { part: 'porte', label: 'Verrouillage de la porte' },
    { part: 'prises', label: 'Prises oubliées' },
    { part: 'passages', label: 'Prévenir pendant une absence' }
];

const isChanged = ({ changed, added, removed }: Change) => changed + added + removed > 0;

export const hasChanges = (changes: Changes) => Object.values(changes).some(isChanged);

// « 1 ajoutée, 2 supprimées, 3 inchangées ».
function tell({ added, changed, removed, same }: Change, e: string): string {
    const counts: [number, string][] = [[added, 'ajouté'], [changed, 'changé'], [removed, 'supprimé'], [same, 'inchangé']];
    return counts.filter(([count]) => count > 0).map(([count, word]) => `${count} ${word}${e}${count > 1 ? 's' : ''}`).join(', ') || `aucun${e}`;
}

export const tellChanges = (changes: Changes): Line[] => [
    ...PARTS.map(({ part, label, e }) => ({ label, text: tell(changes[part], e) })),
    ...SINGLES.map(({ part, label }) => ({ label, text: isChanged(changes[part]) ? 'changé' : 'inchangé' }))
];
