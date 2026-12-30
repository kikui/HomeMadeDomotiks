// Ce que la maison va faire seule d'ici demain soir, dans l'ordre. Rien n'est gardé ici : chaque modèle dit ce qui l'attend (findUntil), d'après
// ce qu'il lit lui-même pour agir. Une chose de plus que la maison fait à une heure connue s'ajoute ici.
const { dateOf, momentOf, shiftDay } = require('../helpers/clock');
const Absence = require('./absence.model');
const Horaire = require('./horaire.model');
const Minuterie = require('./minuterie.model');
const Pause = require('./pause.model');
const Reveil = require('./reveil.model');

// « AAAA-MM-JJ HH:MM » à la maison, et pas un instant : l'horloge et le fuseau du téléphone n'y changent rien.
const split = (at) => {
    const [day, time] = momentOf(at).split(' ');
    return { day, time };
};
const stateOf = (isLate) => (isLate ? 'late' : 'planned');

// { today, isAway, events: [{ kind, day, time, state, … }] } ; state : « planned », « late » (l'heure est passée, elle réessaie), et pour un
// réveil « rising » (en cours) ou « skipped » (jour sauté).
exports.get = function () {
    const today = momentOf(Date.now()).slice(0, 10);
    const tomorrow = shiftDay(today, 1);
    // La dernière milliseconde de demain.
    const end = dateOf(`${shiftDay(tomorrow, 1)} 00:00`) - 1;
    const isAway = Absence.isActive();
    const events = [
        // Pendant une absence, ils passent leur tour ; personne ne sait quand elle finira.
        ...(isAway ? [] : Horaire.findUntil(tomorrow).map(({ at, action, ambiance, time, isLate }) =>
            ({ at, kind: 'horaire', state: stateOf(isLate), action, ambiance, moment: time }))),
        ...(isAway ? [] : Reveil.findUntil(end).map(({ at, lamp, brightness, time, state }) =>
            ({ at, kind: 'reveil', state, lamp, brightness, until: time }))),
        ...Minuterie.findUntil(end).map(({ at, lamp, room, isLate }) => ({ at, kind: 'minuterie', state: stateOf(isLate), lamp, room })),
        ...Pause.findUntil(end).map(({ at, room }) => ({ at, kind: 'pause', state: 'planned', room })),
    ];
    return {
        today, isAway,
        events: events.sort((a, b) => a.at - b.at).map(({ at, kind, ...event }) => ({ kind, ...split(at), ...event })),
    };
};
