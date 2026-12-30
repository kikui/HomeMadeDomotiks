import { Target } from './regle.model';

// Ce que porte une prise. Jamais un chauffage : l'API le refuse.
export type PriseKind = 'fan' | 'dehumidifier';

// Pourquoi une prise tourne, et depuis quand.
export interface PriseRunning {
    by: 'rule' | 'hand' | 'voice';
    // Pour une règle : ce qui l'a lancée, et la pièce de son capteur ; null si on ne sait plus.
    measure: AirMeasure | null;
    room: string | null;
    // La pièce est redescendue, mais ses règles sont en pause : elles l'éteindront ensuite.
    isPaused: boolean;
    // null : elle tournait déjà quand l'API l'a découverte.
    minutes: number | null;
}

// Une prise commandée, telle que la donne l'API avec les lampes (voir API/PROTOCOLE-CARTE.md).
export interface Prise extends Target {
    name: string;
    room: string | null;
    kind: PriseKind;
    // État réel, annoncé par la carte.
    isActive: boolean;
    // L'ordre que la carte n'a pas encore confirmé, sinon null.
    wanted: { isActive: boolean } | null;
    isOnline: boolean;
    // null : à l'arrêt, carte muette, ou allumée à l'instant.
    running: PriseRunning | null;
}

export type AirMeasure = 'temperature' | 'humidity';

// La pièce du capteur passe au-dessus de `above` : la prise s'allume, puis s'éteint une fois la mesure redescendue.
export interface RegleAir {
    id: string;
    sensor: Target;
    plug: Target;
    measure: AirMeasure;
    // En °C ou en %.
    above: number;
    isEnabled: boolean;
}
