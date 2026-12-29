// Une serrure simulée, tout en mémoire. Verrouillée au démarrage : un redémarrage n'ouvre jamais la porte.
//
// Une vraie serrure suivra la même interface (promesses permises, toute erreur veut dire qu'elle est injoignable) :
//   name, isSimulated
//   read()    → { isLocked }
//   unlock(), lock()    un ordre déjà exécuté ne fait rien
class SimulatedLock {
    name = "Porte d'entrée";
    isSimulated = true;
    #isLocked = true;

    read() {
        return { isLocked: this.#isLocked };
    }

    unlock() {
        this.#isLocked = false;
    }

    lock() {
        this.#isLocked = true;
    }
}

exports.SimulatedLock = SimulatedLock;
