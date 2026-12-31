// La réponse à « qu'est-ce qui s'est passé aujourd'hui ? », lue dans le journal de la maison : quelques lignes, ce qui a échoué d'abord. Rien ici ne donne d'ordre.
const { dateOf, dayText, momentOf, shiftDay } = require('../helpers/clock');
const Absence = require('../models/absence.model');
const Journal = require('../models/journal.model');
const { tellTime } = require('./reveiller');

// Au-delà, la page Journal se lit mieux.
const MAX_TOLD = 5;

const dayAt = (date) => momentOf(date).slice(0, 10);
const timeAt = (date) => tellTime(momentOf(date).slice(11));
const plural = (count, word) => `${count} ${word}${count > 1 ? 's' : ''}`;

// { from, to, name } en ms, ou null si aucune absence n'est connue.
const periodOf = exports.periodOf = function (asked) {
    const today = dayAt(Date.now());
    if (asked === 'today') return { from: dateOf(`${today} 00:00`), to: Date.now(), name: "Aujourd'hui" };
    if (asked === 'yesterday') {
        const day = shiftDay(today, -1);
        return { from: dateOf(`${day} 00:00`), to: dateOf(`${today} 00:00`) - 1, name: `Hier, ${dayText(day)}` };
    }
    const last = Absence.findLast();
    if (!last) return null;
    const { from, to } = last;
    const [start, end] = [from, to].map((date) => date && dayText(dayAt(date)));
    if (to === null) return { from, to: Date.now(), name: `Depuis le départ, ${start} à ${timeAt(from)}` };
    const when = start === end ? `${start} de ${timeAt(from)} à ${timeAt(to)}` : `du ${start} à ${timeAt(from)} au ${end} à ${timeAt(to)}`;
    return { from, to, name: `Pendant la dernière absence, ${when}` };
};

// Une lampe ou une prise qu'une règle allume et éteint toute la journée : à dire en dernier.
const isRoutine = ({ text }) => /^(?:Allumé|Éteint) : /.test(text);
const rankOf = (line) => (line.problem !== null ? 0 : isRoutine(line) ? 2 : 1);

// La même chose plusieurs fois ne prend qu'une ligne.
function group(lines) {
    const groups = Map.groupBy(lines, ({ text, problem }) => JSON.stringify([text, problem]));
    return [...groups.values()].map((same) => ({ first: same[0], last: same.at(-1), count: same.length }));
}

function tellGroup({ first, last, count }, isOneDay) {
    // « mardi 15 » : une absence peut durer plus d'une semaine.
    const at = (date, link) => (isOneDay ? '' : `${dayText(dayAt(date)).split(' ').slice(0, 2).join(' ')}${link}`) + timeAt(date);
    const how = count > 1 ? `${count} fois, la dernière ${isOneDay ? 'à ' : ''}${at(last.at, ' à ')}` : first.how && first.how[0].toLowerCase() + first.how.slice(1);
    return `${at(first.at, ', ')} – ${first.text}${how ? ` (${how})` : ''}${first.problem ? ` : ${first.problem}` : ''}.`;
}

// isAdmin : la voix et le compte connecté sont tous deux d'un administrateur ; sinon, rien de l'ouverture de la porte, et le dire toujours, qu'il y en ait eu ou non.
exports.tellJournal = async function ({ period: asked }, { isAdmin }) {
    const period = periodOf(asked);
    if (!period) return "Aucune absence connue : le mode absence n'a pas servi. Pour la journée, demandez « qu'est-ce qui s'est passé aujourd'hui ? ».";
    const { from, to, name } = period;
    const { lines: found, isCut } = await Journal.findBetween(from, to, { isAdmin });
    // Déjà dit par la période.
    const lines = found.filter(({ text, problem }) => !(asked === 'away' && [Absence.LEFT, Absence.BACK].includes(text) && problem === null));
    const notes = [
        from < Date.now() - Journal.KEEP_MS && 'Le journal ne garde que huit jours.',
        !isAdmin && "Les ouvertures de la porte ne se disent qu'à un administrateur.",
    ];
    const join = (...parts) => parts.flat().filter(Boolean).join('\n');
    if (lines.length === 0) return join(`${name} : rien au journal. Les lampes commandées à la main n'y sont pas.`, notes);

    const failed = lines.filter(({ problem }) => problem !== null).length;
    const groups = group(lines);
    const told = groups.toSorted((a, b) => rankOf(a.first) - rankOf(b.first) || b.last.at - a.last.at).slice(0, MAX_TOLD);
    const left = lines.length - told.reduce((sum, { count }) => sum + count, 0);
    const isOneDay = dayAt(from) === dayAt(to);
    return join(
        `${name} : ${isCut ? 'plus de ' : ''}${plural(lines.length, 'ligne')} au journal${failed > 0 ? `, dont ${plural(failed, 'problème')}` : ''}.`,
        told.sort((a, b) => a.first.at - b.first.at).map((one) => tellGroup(one, isOneDay)),
        left > 0 && `Et ${left > 1 ? `${left} autres lignes` : '1 autre ligne'} dans le journal (page Règles).`,
        notes,
    );
};
