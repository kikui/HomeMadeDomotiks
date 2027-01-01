// Une phrase à redire : la tournure que la reconnaissance entend le mieux, d'après `npm run voix:mesurer` (README.md). Un conseil se lit, il ne fait
// rien. Il ne sort donc que si la phrase y ressemble, et jamais quand une des deux écoutes porte un « pas », une question, une durée…
const { nearAmbiance, saysRefused } = require('./comprendre');
const { wordsOf } = require('./mots');

// « Je suis rentré » s'entend « je s'y rentrais », « je sais rentrer ». Rien après : « je suis rentré tard » ne revient pas.
const CAME_BACK = /^(?:(?:bonjour|salut) )?(?:je|on|nous)(?: (?:suis|sais|somes|est|s|y|si|sy|cis|cite)){0,2} r?entr(?:e[rsz]?|es|ais?|ait|ez)$/;
// « Lance les autres robots » : « lance le robot » se perd bien plus souvent que « lance l'aspirateur ».
const LAUNCH_ROBOT = /^l[ai]nce (?:.* )?robot(?:s|eur)?(?: \S+)?$/;
const isOther = ({ type, text, isAsked, isTimed, isAlarm, isPause, isSkip }) => type !== 'refused' || isAsked || isTimed || isAlarm || isPause || isSkip || saysRefused(text);

/**
 * heard : pour chaque écoute, ce que rend understand() et le `text` entendu ; house : comme pour understand(). Rend la phrase à montrer, ou null.
 */
exports.advise = function (heard, { ambiances }) {
    if (heard.some(isOther)) return null;
    for (const { text } of heard) {
        if (CAME_BACK.test(wordsOf(text).join(' '))) return 'Pour dire que vous rentrez, « je suis de retour » s’entend mieux.';
        if (LAUNCH_ROBOT.test(wordsOf(text).join(' '))) return 'Pour lancer le robot, « lance l’aspirateur » s’entend mieux.';
        const ambiance = nearAmbiance(text, ambiances);
        if (ambiance) return `Pour cette ambiance, « lance l’ambiance ${ambiance.name} » s’entend mieux.`;
    }
    // « Bonne nuit » seul, 8 fois sur 40.
    const isSilent = heard.every(({ text }) => wordsOf(text).length === 0);
    return isSilent && ambiances.length > 0 ? 'Deux mots seuls se perdent parfois : pour une ambiance, « lance l’ambiance », puis son nom, s’entend mieux.' : null;
};
