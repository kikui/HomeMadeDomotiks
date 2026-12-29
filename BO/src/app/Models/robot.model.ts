export type RobotStatus = 'cleaning' | 'returning' | 'docked' | 'idle' | 'error';
export type RobotOrder = 'start' | 'stop' | 'dock';

export interface Robot {
    name: string;
    isSimulated: boolean;
    // null tous les deux : injoignable depuis le démarrage de l'API.
    status: RobotStatus | null;
    battery: number | null;
    // Ce qui le bloque.
    problem: string | null;
    // false : le reste est le dernier état connu.
    isOnline: boolean;
}
