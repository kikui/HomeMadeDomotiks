import { Target } from './regle.model';

// Ce que porte une prise. Jamais un chauffage : l'API le refuse.
export type PriseKind = 'fan' | 'dehumidifier';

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
