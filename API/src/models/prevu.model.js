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
// En retard aussi dès que la minute dite est passée, quelle qu'en soit la raison : la maison vient de redémarrer, par exemple.
const MINUTE_MS = 60_000;
const isOver = (at) => Math.floor(at / MINUTE_MS) < Math.floor(Date.now() / MINUTE_MS);
const stateOf = (at, state) => (isOver(at) ? 'late' : state);

// { today, isAway, events: [{ kind, day, time, state, … }] } ; state : « planned », « late » (l'heure est passée, elle réessaie), « skipped »
// (horaire ou réveil sauté ce jour-là), et pour un réveil « rising » (en cours). id et on : de quoi en sauter un, ou le rétablir (setSkipped).
exports.get = function () {
    const today = momentOf(Date.now()).slice(0, 10);
    const tomorrow = shiftDay(today, 1);
    // La dernière milliseconde de demain.
    const end = dateOf(`${shiftDay(tomorrow, 1)} 00:00`) - 1;
    const isAway = Absence.isActive();
    const events = [
        // Pendant une absence, ils passent leur tour ; personne ne sait quand elle finira.
        ...(isAway ? [] : Horaire.findUntil(tomorrow).map(({ at, id, on, action, ambiance, time, state }) =>
            ({ at, kind: 'horaire', state: stateOf(at, state), id, on, action, ambiance, moment: time }))),
        ...(isAway ? [] : Reveil.findUntil(end).map(({ at, id, on, lamp, brightness, time, state }) =>
            ({ at, kind: 'reveil', state: state === 'rising' ? stateOf(at, state) : state, id, on, lamp, brightness, until: time }))),
        ...Minuterie.findUntil(end).map(({ at, lamp, room, plug, isLate }) => ({ at, kind: 'minuterie', state: stateOf(at, isLate ? 'late' : 'planned'), lamp, room, plug })),
        ...Pause.findUntil(end).map(({ at, room }) => ({ at, kind: 'pause', state: 'planned', room })),
    ];
    return {
        today, isAway,
        events: events.sort((a, b) => a.at - b.at).map(({ at, kind, ...event }) => ({ kind, ...split(at), ...event })),
    };
};
