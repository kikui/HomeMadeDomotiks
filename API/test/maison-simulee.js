// Une maison entière qui vit en accéléré : quelqu'un va et vient, appuie, règle, part en voyage ; l'API redémarre, les cartes se
// débranchent, la serrure et le robot font des leurs. Tout est tiré au sort d'une graine : la même graine rejoue la même vie.
// Un arbitre, qui ne lit que ce que la maison montre (lampes, prises, journal), relève tout ce qui contredit ce qu'on a promis à l'habitant.
// Avant de charger ce fichier : TIME_ZONE et POSITION. Avant vivre() : mongoose connecté et l'heure (Date) simulée par `mock`.
const crypto = require('node:crypto');
const path = require('node:path');
const { mock } = require('node:test');
const mongoose = require('mongoose');
const { SimulatedCard } = require('../scripts/carte-simulee');

const S = 1000;
const MIN = 60 * S;
const H = 60 * MIN;
const SRC = path.join(__dirname, '..', 'src') + path.sep;
const MODELES = ['absence', 'air', 'alerte', 'ambiance', 'appareil', 'capteur', 'carte', 'fenetre', 'horaire', 'journal', 'lumos', 'marche', 'minuterie', 'oubli', 'passage', 'pause', 'porte', 'prevu', 'prise', 'regle', 'reglages', 'reveil', 'robot'];
// Le retard que rattrapent horaires, réveils et minuteries.
const RETARD = 10 * MIN;
// Un ordre donné est exécuté, ou oublié, dans ce délai.
const SUITE = 7 * S;
// Une alerte commence ou finit à cela près.
const MARGE = 12 * S;
// Les seuils par défaut, et la mesure à partir de laquelle l'alerte cesse.
const EXCES = {
    froid: { mesure: 'temperature', kind: 'cold', debut: 'trop froid', fin: 'température revenue à la normale', depasse: (v) => v < 15, estFini: (v) => v >= 15.5 },
    chaud: { mesure: 'temperature', kind: 'hot', debut: 'trop chaud', fin: 'température redescendue à la normale', depasse: (v) => v > 28, estFini: (v) => v <= 27.5 },
    humide: { mesure: 'humidity', kind: 'humid', debut: 'trop humide', fin: 'humidité revenue à la normale', depasse: (v) => v > 70, estFini: (v) => v <= 67 },
};
// Une pièce qui se refroidit d'un coup : de combien au moins, sauf s'il y fait encore bon, combien de temps avant de prévenir, et de combien elle remonte une fois refermé.
const CHUTE = { debut: 'fenêtre peut-être ouverte', fin: 'la température remonte', baisse: 3, bon: 19, attente: 10 * MIN, remontee: 1 };

// L'API n'interroge le robot et la serrure que toutes les 30 secondes.
const LECTURE = 30 * S + MARGE;
// Après le retour, une lampe simulée dont la carte s'est tue plus longtemps est à qui vit là.
const OUBLI = 12 * H;
// Ce qui peut leur arriver, et l'attente avant de prévenir.
const SOUCIS = { 'ne répond plus': { attente: 10 * MIN, fin: 'répond à nouveau' }, bloqué: { attente: 2 * MIN, fin: 'débloqué' } };

// Une absence : le temps de sortir, celui de rentrer et de le dire, et une pièce restée vide assez longtemps pour que la fois d'après soit une autre visite.
const SORTIR = 5 * MIN;
const RENTRER = 5 * MIN;
const ENTRE_VISITES = 30 * MIN;

const TOUS = [1, 2, 3, 4, 5, 6, 7];
const LAMPES = {
    bas: [
        { id: 'plafond', name: 'Plafonnier', room: 'Salon', isActive: false },
        { id: 'bande', name: 'Bande LED', room: 'Salon', isActive: false, color: '#ffb066', brightness: 60 },
    ],
    haut: [
        { id: 'chevet', name: 'Chevet', room: 'Chambre', isActive: false, brightness: 70 },
        { id: 'applique', name: 'Applique', room: 'Couloir', isActive: false },
    ],
};
// Le capteur du couloir est sur l'autre carte que sa lampe.
const CAPTEURS = { bas: ['salon', 'couloir'], haut: ['chambre'] };
const CARTE_DE = { salon: 'bas', couloir: 'bas', chambre: 'haut' };
// Des prises, chacune sur une autre carte que le capteur de sa règle, sauf le brasseur ; le déshumidificateur sert la chambre depuis le couloir.
const PRISES = {
    bas: [
        { id: 'deshumidificateur', name: 'Déshumidificateur', room: 'Couloir', kind: 'dehumidifier', isActive: false },
        { id: 'brasseur', name: 'Brasseur', room: 'Couloir', kind: 'fan', isActive: false },
    ],
    haut: [{ id: 'ventilateur', name: 'Ventilateur', room: 'Salon', kind: 'fan', isActive: false }],
};
const AIRS_DE_BASE = [
    { sensor: { card: 'bas', id: 'salon' }, plug: { card: 'haut', id: 'ventilateur' }, measure: 'temperature', above: 26 },
    { sensor: { card: 'bas', id: 'salon' }, plug: { card: 'haut', id: 'ventilateur' }, measure: 'humidity', above: 65 },
    { sensor: { card: 'haut', id: 'chambre' }, plug: { card: 'bas', id: 'deshumidificateur' }, measure: 'humidity', above: 60 },
    { sensor: { card: 'bas', id: 'couloir' }, plug: { card: 'bas', id: 'brasseur' }, measure: 'temperature', above: 25 },
];
// De combien la mesure doit repasser sous le seuil, combien de temps elle doit durer, et le silence au bout duquel tout s'éteint.
const RECUL = { temperature: 1, humidity: 5 };
const TENUE = MIN;
const SILENCE = 10 * MIN;
// Une prise allumée par quelqu'un prévient au bout de ce temps, plus court que d'origine : il en faut dans chaque semaine.
const PRISE_OUBLIEE = 2;
const lampe = (cle) => ({ card: cle.split('/')[0], id: cle.split('/')[1] });

const REGLES_DE_BASE = [
    { sensor: { card: 'bas', id: 'salon' }, room: 'Salon', offAfterMinutes: 5 },
    { sensor: { card: 'bas', id: 'salon' }, lamp: lampe('bas/bande'), offAfterMinutes: 5, brightness: 10, color: '#ff0000', from: '22:00', to: '07:00' },
    { sensor: { card: 'bas', id: 'couloir' }, lamp: lampe('haut/applique'), offAfterMinutes: 1 },
    { sensor: { card: 'haut', id: 'chambre' }, lamp: lampe('haut/chevet'), offAfterMinutes: 10, brightness: 30, from: 'sunset', to: '23:00' },
];
const AMBIANCES_DE_BASE = {
    'Bonne nuit': { lamps: Object.entries(LAMPES).flatMap(([card, l]) => l.map(({ id }) => ({ card, id, isActive: false }))), plugsOff: [lampe('haut/ventilateur'), lampe('bas/deshumidificateur')], locksDoor: true },
    'Soirée': { lamps: [{ ...lampe('bas/bande'), isActive: true, brightness: 85, color: '#00ff00' }, { ...lampe('bas/plafond'), isActive: false }] },
    'Ronde': { lamps: [{ ...lampe('bas/plafond'), isActive: false }], locksDoor: true },
};
const HORAIRES_DE_BASE = [
    { ambiance: 'Bonne nuit', time: '23:00', days: TOUS },
    { ambiance: 'Soirée', time: 'sunset+15', days: TOUS },
    // N'existe pas le jour du passage à l'heure d'été, passe deux fois à celui de l'heure d'hiver.
    { ambiance: 'Ronde', time: '02:30', days: TOUS }, // ou 02:00, ou 02:55
    { action: 'robot', time: '10:00', days: [1, 3, 5] },
];
const REVEILS_DE_BASE = [
    { lamp: lampe('haut/chevet'), brightness: 80, minutes: 30, time: '07:00', days: [1, 2, 3, 4, 5] },
    { lamp: lampe('haut/chevet'), brightness: 75, minutes: 45, time: '09:00', days: [6, 7] },
    // La montée commence la veille.
    { lamp: lampe('bas/bande'), brightness: 50, minutes: 30, time: '00:10', days: [3, 6] },
];

// Un tirage qui se rejoue (mulberry32).
function hasard(graine) {
    let a = graine >>> 0;
    const nombre = () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let x = Math.imul(a ^ (a >>> 15), 1 | a);
        x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
        return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
    };
    const entre = (min, max) => min + nombre() * (max - min);
    return { nombre, entre, parmi: (liste) => liste[Math.floor(nombre() * liste.length)], chance: (p) => nombre() < p };
}

// lundi : « AAAA-MM-JJ ». Rend { contradictions, vecu } : ce qui cloche, et combien de fois chaque chose est arrivée.
// avecPassants : quelqu'un d'autre, ou un animal, passe pendant les absences. Sans, une graine rejoue la vie d'avant eux. avecFenetres : de même, une fenêtre s'ouvre chaque jour.
// scene : une vie écrite au lieu d'être tirée au sort, pour rejouer un cas précis ; il ne se passe alors que ce qu'elle prévoit, jusqu'à l'instant qu'elle rend.
exports.vivre = async function ({ graine, lundi, jours = 7, avecPassants = true, avecFenetres = true, scene = null }) {
    const de = hasard(graine);
    // Des délais et des heures différents d'une graine à l'autre.
    const soirees = hasard(graine + 86028121);
    // Une semaine sur deux, l'applique du couloir n'a pas de règle : au retour, rien d'autre que l'absence ne l'éteindra.
    const sansRegle = soirees.chance(0.5);
    const REGLES = REGLES_DE_BASE.map((regle) => ({ ...regle, offAfterMinutes: Math.ceil(de.entre(0, 12)) })).filter(({ sensor }) => !(sansRegle && sensor.id === 'couloir'));
    // Un tirage à part, comme tout ce qui s'est ajouté depuis : les graines d'avant rejouent à peu près la même vie.
    const nuits = hasard(graine + 15485863);
    const ronde = nuits.parmi(['02:00', '02:30', '02:55']);
    const HORAIRES = HORAIRES_DE_BASE.map((horaire) => (horaire.ambiance === 'Bonne nuit' ? { ...horaire, time: de.parmi(['22:15', '23:00', '23:45', '00:00']) }
        : horaire.ambiance === 'Ronde' ? { ...horaire, time: ronde } : horaire));
    const REVEILS = REVEILS_DE_BASE.map((reveil) => ({ ...reveil, minutes: de.parmi([1, 10, 30, 45, 90]) }));
    // Ce qui est réglé en ce moment, avec l'identifiant de chaque chose : un fichier remis les change (changerRegle et les suivantes).
    const AMBIANCES = structuredClone(AMBIANCES_DE_BASE);
    const contradictions = [];
    const vecu = {};
    const compter = (quoi) => { vecu[quoi] = (vecu[quoi] ?? 0) + 1; };
    // Les derniers faits, pour comprendre une contradiction.
    const trace = [];

    // ---- La maison
    let api = null;
    let t = 0;
    let agiteJusqua = 0;
    const agenda = [];
    const prevoir = (at, faire) => agenda.push({ at: Math.round(at / S) * S, faire });
    const cartes = {};
    const cles = Object.entries(LAMPES).flatMap(([card, l]) => l.map(({ id }) => `${card}/${id}`));
    const vraie = (cle) => cartes[lampe(cle).card].lamps.find(({ id }) => id === lampe(cle).id);
    const clesPrises = Object.entries(PRISES).flatMap(([card, l]) => l.map(({ id }) => `${card}/${id}`));
    const vraiePrise = (cle) => cartes[lampe(cle).card].plugs.find(({ id }) => id === lampe(cle).id);
    const habitant = { piece: 'salon', oubli: null };
    // Quelqu'un d'autre, ou un animal, pendant une absence.
    const passant = { piece: null };
    const present = (capteur) => (habitant.piece === capteur && habitant.oubli !== capteur) || passant.piece === capteur;
    // Le temps qu'il fait dans chaque pièce, et les sondes qui ne se lisent plus.
    const climat = Object.fromEntries(Object.keys(CARTE_DE).map((id) => [id, { temperature: 20, humidity: 50, cassees: new Set() }]));
    const mesurer = (id, nom) => (climat[id].cassees.has(nom) ? null : climat[id][nom]);
    // La serrure et le robot : des appareils, ils survivent aux redémarrages.
    const serrure = {
        name: 'Porte', isSimulated: true, muette: false, isLocked: true, ouverteA: 0, parleDepuis: 0,
        repondre() { if (this.muette) throw new Error('muette'); },
        read() { this.repondre(); return { isLocked: this.isLocked }; },
        lock() { this.repondre(); this.isLocked = true; },
        unlock() { this.repondre(); this.isLocked = false; },
    };
    let robot;

    // ---- L'arbitre
    // Pannes finies ou en cours : { qui: 'api' | 'bas' | 'haut', debut, fin }.
    const pannes = [];
    const enPanne = (qui) => pannes.some((p) => p.qui === qui && p.fin === Infinity);
    // Rien n'a manqué à ceux-là depuis cet instant.
    const calme = (depuis, ...qui) => !pannes.some((p) => qui.includes(p.qui) && p.fin > depuis);
    const absence = { active: false, depuis: 0, finie: 0, robots: 0 };
    // Ce que l'API a pu entendre pendant l'absence, capteur par capteur. vide : sa pièce a été vue vide depuis le départ ; visite : { debut, dernier, dite, vue } ou null.
    // aDire : les visites dont la ligne peut encore venir, celle en cours comprise ; ignores : les capteurs qu'on n'écoute pas.
    const passages = Object.fromEntries(Object.keys(CARTE_DE).map((id) => [id, { vide: false, visite: null, aDire: [] }]));
    let ignores = new Set();
    // Un tirage à part.
    const passants = hasard(graine + 141650939);
    const suivi = Object.fromEntries(cles.map((cle) => [cle, {
        // Qui a pu l'allumer.
        // su : l'état que l'API a entendu en dernier, null si elle a redémarré depuis.
        su: null, par: new Set(), change: 0, ordre: { at: 0 }, geste: 0, coupure: 0, minutee: 0, gout: null,
        // Allumée par la présence simulée au moment du retour, et pas encore vue éteinte par l'API : à éteindre.
        aRendre: false,
        // Entendue éteinte depuis : jugée d'abord, oubliée ensuite.
        estRendue: false,
        // Les règles changées ou retirées par un fichier pendant qu'elle brillait, et quand.
        dues: [], regleA: 0,
        // Un fichier a arrêté le réveil qui l'avait allumée, à cet instant : à éteindre. 0 sinon.
        aCouper: 0, coupeA: 0,
    }]));
    const entendu = Object.fromEntries(Object.keys(CARTE_DE).map((id) => [id, { present: null, vide: 0, arrivee: 0 }]));
    const echeances = [];
    const minuteries = [];
    // Celles des prises : { id, cle, minutes, debut, at, vivante, flou, lance, finieA }. flou : vue à l'arrêt depuis, elle s'en est peut-être allée ;
    // lance : elle l'a aussi allumée ; finieA : annulée ou remplacée, à cet instant.
    const minuteriesPrises = [];
    const verifs = [];
    const heure = (at = t) => new Date(at).toLocaleString('sv-SE', { timeZone: 'Europe/Paris' });
    const dire = (texte) => {
        trace.push(`${heure()} ${texte}`);
        if (trace.length > 400) trace.shift();
    };
    const dejaDit = new Map();
    function contredit(promesse, detail) {
        dire(`✗ ${promesse} : ${detail}`);
        // Une contradiction qui dure ne remplit pas la liste.
        const [cle, avant] = [`${promesse} ${detail}`, dejaDit.get(`${promesse} ${detail}`) ?? 0];
        dejaDit.set(cle, t);
        if (t - avant > 30 * MIN) contradictions.push({ promesse, detail, quand: heure(), graine, lundi, trace: [...trace] });
    }
    const nomme = (cle) => (gens) => gens.lamp ? `${gens.lamp.card}/${gens.lamp.id}` === cle : cle.startsWith('bas/') && gens.room === 'Salon';
    const reglesDe = (cle) => REGLES.filter(({ isEnabled = true }) => isEnabled).filter(nomme(cle));
    // Celles qui l'éteindront : les siennes, sinon celles qu'un fichier a retirées depuis qu'elle brille.
    const eteignent = (cle) => (reglesDe(cle).length > 0 ? reglesDe(cle) : suivi[cle].dues);
    const dansSesHeures = ({ from = null, to }) => from === null || api.Soleil.isBetween(from, to);
    // La pause des règles d'une pièce ; ici, une règle n'éclaire que la pièce de son capteur. fin : la pièce compte comme vide à partir de là.
    const pauses = Object.fromEntries(Object.keys(CARTE_DE).map((id) => [id, { debut: 0, jusqua: 0, estVue: false, fin: 0 }]));
    const enPause = (id, at = t) => at < pauses[id].jusqua;
    const libre = (id) => Math.max(entendu[id].vide, pauses[id].fin);
    const pieceVide = (cle, marge = -S) => eteignent(cle).every(({ sensor, offAfterMinutes }) =>
        entendu[sensor.id].present === false && !enPause(sensor.id) && t - libre(sensor.id) >= offAfterMinutes * MIN + marge);
    // Un capteur pas entendu depuis le démarrage ne laisse pas la lampe allumée pour toujours : sa pièce compte comme vide depuis lui.
    const compteVide = (cle) => eteignent(cle).every(({ sensor, offAfterMinutes }) => !enPause(sensor.id) && t >= offAfterMinutes * MIN - S
        + (entendu[sensor.id].relu ? Math.max(apiDepuis, pauses[sensor.id].fin) : entendu[sensor.id].present === false ? libre(sensor.id) : Infinity));
    const enSoiree = () => {
        const { minute } = api.Clock.houseTime(t);
        return t >= absence.depuis + 15 * MIN - S && minute >= 18 * 60 && minute <= 23 * 60 + 15;
    };
    const lampesDe = (e) => e.lampes ?? AMBIANCES[e.horaire?.ambiance]?.lamps ?? [];
    const prisesDe = (e) => e.prises ?? AMBIANCES[e.horaire?.ambiance]?.plugsOff ?? [];
    const horaireEnCours = (cle, isActive) => echeances.some((e) => e.horaire?.ambiance && t >= e.at && t <= e.at + RETARD + SUITE
        && lampesDe(e).find((l) => nomDe(l) === cle)?.isActive === isActive && !e.tenues?.has(cle));
    const montees = (cle) => echeances.filter((e) => e.reveil && `${e.reveil.lamp.card}/${e.reveil.lamp.id}` === cle
        && t >= e.debut && t <= e.at + RETARD + SUITE && !(e.finiA < t - SUITE));

    // Pourquoi la maison a pu allumer cette lampe à l'instant.
    function raisonsAllumer(cle) {
        const vu = suivi[cle];
        const raisons = new Set();
        if (vu.ordre.isActive === true && t - vu.ordre.at <= SUITE) raisons.add('main');
        if (horaireEnCours(cle, true)) raisons.add('horaire');
        if (reglesDe(cle).some((r) => t - entendu[r.sensor.id].arrivee <= SUITE && !enPause(r.sensor.id, entendu[r.sensor.id].arrivee))) raisons.add('règle');
        if (montees(cle).length > 0) raisons.add('réveil');
        if (absence.active) {
            for (const interdit of ['horaire', 'règle', 'réveil']) if (t - absence.depuis > SUITE) raisons.delete(interdit);
            if (enSoiree()) raisons.add('absence');
        }
        return raisons;
    }
    function raisonEteindre(cle) {
        const vu = suivi[cle];
        if (vu.ordre.isActive === false && t - vu.ordre.at <= SUITE) return 'main';
        if (horaireEnCours(cle, false)) return 'horaire';
        if (minuteries.some((m) => m.vivante && m.cles.includes(cle) && t >= m.at && t <= m.at + RETARD + SUITE)) return 'minuterie';
        if (absence.active) {
            const duVisiteur = vu.par.has('main') && vu.par.size === 1 && vu.change > absence.depuis + SUITE;
            if (!duVisiteur || enSoiree() || !calme(absence.depuis, lampe(cle).card)) return 'absence';
            return null;
        }
        if (vu.par.has('absence') && t - absence.finie <= SUITE) return 'retour';
        if (vu.aRendre && reglesDe(cle).length === 0 && t - absence.finie <= OUBLI && !calme(t - SUITE, 'api', lampe(cle).card)) return 'retour, carte revenue';
        if ((vu.par.has('règle') || vu.par.has('absence') || vu.aRendre) && eteignent(cle).length > 0 && (pieceVide(cle) || compteVide(cle))) return 'règle';
        // L'ordre était parti juste avant que le fichier change la règle.
        if (vu.par.has('règle') && t - vu.regleA <= SUITE) return 'règle';
        // Coupé, puis relancé dans la même seconde par sa nouvelle heure : l'extinction se voit quand même.
        if ((vu.aCouper && t - vu.aCouper <= OUBLI) || t - vu.coupeA <= SUITE) return 'réveil retiré';
        return null;
    }

    function changement(cle, avant, apres) {
        const vu = suivi[cle];
        if (!avant.isActive && apres.isActive) {
            const raisons = raisonsAllumer(cle);
            dire(`${cle} allumée par la maison (${[...raisons].join(', ') || 'personne'}) ${apres.brightness ?? ''}`);
            if (raisons.size === 0) contredit('rien ne s’allume sans raison', cle);
            for (const raison of raisons) compter(`allumée : ${raison}`);
            Object.assign(vu, { par: raisons, change: t, dues: [], aCouper: 0 });
        } else if (avant.isActive && !apres.isActive) {
            const raison = raisonEteindre(cle);
            dire(`${cle} éteinte par la maison (${raison})`);
            if (!raison) contredit('rien ne s’éteint sans raison', `${cle}, allumée par ${[...vu.par].join(', ')}`);
            compter(`éteinte : ${raison}`);
            if (raison !== 'réveil') for (const e of montees(cle)) if (t >= e.debut) e.gene ??= t;
            Object.assign(vu, { par: new Set(), change: t, dues: [], aCouper: 0 });
        } else if (apres.isActive && avant.brightness !== apres.brightness) {
            const estPermis = t - vu.ordre.at <= SUITE || horaireEnCours(cle, true) || montees(cle).length > 0;
            if (!estPermis) contredit('une lampe allumée garde son intensité', `${cle} : ${avant.brightness} → ${apres.brightness}`);
        }
    }

    // Ce que l'habitant a choisi pour cette lampe : elle doit l'avoir chaque fois qu'elle est éteinte.
    function choisir(cle, { brightness, color }) {
        const vu = suivi[cle];
        vu.gout = { ...vu.gout, ...(brightness && { brightness }), ...(color && { color }) };
        // L'ordre s'est peut-être perdu : on ne sait plus.
        const at = vu.goutA = t;
        verifs.push({ at: t + SUITE, faire: () => { if (!calme(at, 'api', lampe(cle).card)) vu.gout = null; } });
    }
    function gener(cle) {
        for (const e of montees(cle)) e.gene ??= t;
    }

    // Manquée à l'heure dite, carte débranchée : dans les dix minutes, la lampe est réglée au retour, ou laissée à qui y a touché.
    function attendreRetour(e, cle, voulue, text) {
        const [vu, at, avant] = [suivi[cle], t, suivi[cle].su];
        const sa = lampe(cle).card;
        e.tenues ??= new Set();
        // Déjà changée depuis que l'API l'a entendue, coupure de courant comprise : pour elle, quelqu'un y a touché.
        if (avant && vraie(cle).isActive !== avant.isActive) return void e.tenues.add(cle);
        const suivre = () => {
            if (t > e.at + RETARD - SUITE || absence.depuis >= at || e.estAbandonne) return;
            const vrai = vraie(cle);
            // Touchée, et vue autrement qu'avant la panne : elle est à lui. Appuyer deux fois ne se voit pas.
            if (vu.geste >= at && avant && vrai.isActive !== avant.isActive) e.tenues.add(cle);
            if (!calme(t - SUITE - 5 * S, 'api', sa)) return void verifs.push({ at: t + S, faire: suivre });
            const autre = Math.max(vu.geste, vu.coupure, entendu.salon.arrivee, entendu.couloir.arrivee, entendu.chambre.arrivee) >= at || montees(cle).length > 0
                || echeances.some((x) => x !== e && x.vuA >= at - SUITE) || minuteries.some((m) => m.cles.includes(cle) && m.at >= at - RETARD && m.at <= t);
            if (autre) return;
            compter('retour jugé');
            if (vrai.isActive !== voulue.isActive) contredit('une lampe manquée est réglée au retour de sa carte', `${text} : ${cle}`);
        };
        verifs.push({ at: t + S, faire: suivre });
    }

    // ---- « D'ici demain soir », comparé à ce que l'arbitre attend lui-même
    // Ce qui était annoncé à la dernière lecture : « horaire Soirée 2030-01-15 17:36 ».
    let annonce = new Set();
    let minuteLue = 0;
    // Les horaires sautés depuis la page : ils restent dans la liste, dits comme tels, jusqu'à leur heure.
    const sautes = new Set();
    const nomDe = (l) => `${l.card}/${l.id}`;
    const annonceDe = (sorte, qui, at) => `${sorte} ${qui} ${api.Clock.momentOf(at)}`;
    const quiDe = ({ ambiance }) => ambiance ?? 'robot';
    // Un réveil porte aussi son heure : deux pour la même lampe peuvent commencer ensemble.
    const quiReveil = ({ lamp, time }) => `${nomDe(lamp)} pour ${time}`;
    const cibleDe = ({ lamp, room, plug }) => (lamp ? nomDe(lamp) : plug ? `prise ${nomDe(plug)}` : room.toLowerCase());
    // Ce qui doit y être : [{ cle, at, etats, sur }]. sur false : l'arbitre ne peut pas savoir, y être ou non va.
    function attendus() {
        const liste = [];
        const ajouter = (sorte, qui, at, etats, sur = true) => liste.push({ cle: annonceDe(sorte, qui, at), at, etats, sur });
        // La minute de l'heure dite, les deux se disent ; ensuite, c'est en retard.
        const etatsA = (at, avant = 'planned') => (t < at ? [avant] : t < at + MIN ? [avant, 'late'] : ['late']);
        for (const e of absence.active ? [] : echeances) {
            const depart = e.debut ?? e.at;
            if (depart > t + 50 * H) continue;
            if (e.horaire) {
                if (e.lancements > 0) continue;
                // L'heure doublée : manqué au premier passage, il reste le second.
                const estPasse = t > e.at + RETARD + MIN;
                const at = estPasse && api.Clock.momentOf(e.at + H) === api.Clock.momentOf(e.at) ? e.at + H : e.at;
                if (t > at + RETARD + MIN) continue;
                // L'heure passée pendant l'absence : son tour aussi.
                if (at <= absence.finie) { if (at < absence.depuis || t < absence.finie + 17 * S) ajouter('horaire', quiDe(e.horaire), at, ['planned', 'late'], false); continue; }
                ajouter('horaire', quiDe(e.horaire), at, etatsA(at), t < at + RETARD - MIN);
                continue;
            }
            const [qui, sa] = [quiReveil(e.reveil), e.reveil.lamp.card];
            if (e.finiA || t > e.at + RETARD + 2 * MIN) continue;
            // Arrivé, plus rien n'est à venir.
            if (e.lancements > 0 && t > e.at + 17 * S && calme(e.at - 60 * S, 'api', sa)) continue;
            const estSur = !e.gene && depart > absence.finie;
            if (e.lancements > 0) ajouter('reveil', qui, e.at, etatsA(e.at, 'rising'), estSur && t < e.at);
            else ajouter('reveil', qui, depart, enPanne(sa) ? etatsA(depart) : t < depart ? ['planned'] : ['planned', 'late'], estSur && t < e.at + RETARD - MIN);
        }
        for (const m of minuteries) {
            if (!m.vivante) continue;
            // Un ordre d'éteindre, même perdu, l'a peut-être finie.
            const estTouchee = m.cles.some((cle) => {
                const vu = suivi[cle];
                return t - vu.change <= 7 * S || (vu.ordre.isActive === false && vu.ordre.at >= m.debut) || vu.par.has('règle') || vu.par.has('absence') || vu.coupure >= m.debut || vu.minutee >= m.debut
                    || echeances.some((e) => e.vuA >= m.debut && lampesDe(e).some((l) => nomDe(l) === cle && !l.isActive));
            });
            ajouter('minuterie', m.qui, m.at, etatsA(m.at), !m.flou && !estTouchee && absence.depuis < m.debut && t < m.at);
        }
        for (const m of minuteriesPrises) {
            if (!m.vivante) continue;
            const vu = suiviPrises[m.cle];
            const estTouchee = m.flou || t - vu.change <= 7 * S || vu.coupure >= m.debut || absence.depuis >= m.debut;
            ajouter('minuterie', `prise ${m.cle}`, m.at, etatsA(m.at), !estTouchee && t < m.at);
        }
        for (const [id, { jusqua }] of Object.entries(pauses)) if (t < jusqua) ajouter('pause', id, jusqua, ['planned']);
        return liste;
    }
    function lireAnnonce() {
        minuteLue = Math.floor(t / MIN);
        const { today, isAway, events } = api.Prevu.get();
        if (isAway !== absence.active || today !== api.Clock.houseTime(t).day) contredit('l’annonce sait quel jour on est et si la maison est vide', `${today} ${isAway}`);
        const [demain, bout] = [api.Clock.shiftDay(today, 1), `${jourA(jours)} 00:00`];
        // Les derniers jours, l'arbitre n'attend plus rien : la vie s'arrête là.
        const estLu = (cle) => cle.slice(-16) <= bout;
        const voulus = new Map(attendus().filter(({ cle }) => cle.slice(-16, -6) <= demain && estLu(cle)).map((voulu) => [voulu.cle, voulu]));
        const tous = events.map((event) => {
            const { kind, day, time, state } = event;
            const qui = kind === 'reveil' ? quiReveil({ lamp: event.lamp, time: event.until }) : kind !== 'horaire' ? cibleDe(event)
                : quiDe({ ambiance: event.action === 'robot' ? null : Object.keys(idDe).find((nom) => idDe[nom] === event.ambiance) });
            return { kind, cle: `${kind} ${qui} ${day} ${time}`, state };
        }).filter(({ cle }) => estLu(cle));
        const lus = tous.filter(({ state }) => state !== 'skipped');
        const dits = tous.filter(({ kind, state }) => state === 'skipped' && kind === 'horaire').map(({ cle }) => cle).sort().join(', ');
        const aDire = absence.active ? [] : [...sautes].filter(({ at }) => at > t).map(({ horaire, at }) => annonceDe('horaire', quiDe(horaire), at));
        const voulusSautes = aDire.filter((cle) => cle.slice(-16, -6) <= demain && estLu(cle)).sort().join(', ');
        if (dits !== voulusSautes) contredit('un horaire sauté est dit comme tel', `${dits || 'rien'} au lieu de ${voulusSautes || 'rien'}`);
        compter('annonce lue');
        annonce = new Set(lus.map(({ cle }) => cle));
        if (annonce.size < lus.length) contredit('rien n’est annoncé deux fois', lus.map(({ cle }) => cle).join(', '));
        let avant = 0;
        for (const { cle, state } of lus) {
            const voulu = voulus.get(cle);
            if (!voulu) { contredit('n’est annoncé que ce qui est prévu, à la bonne minute', `${cle} (${state})`); continue; }
            if (!voulu.etats.includes(state)) contredit('l’annonce dit ce qui est en retard', `${cle} : ${state} au lieu de ${voulu.etats.join(' ou ')}`);
            if (state === 'late') compter('annoncé en retard');
            if (voulu.at < avant) contredit('l’annonce est dans l’ordre', cle);
            avant = voulu.at;
        }
        for (const { cle, sur } of voulus.values()) if (sur && !annonce.has(cle)) contredit('l’annonce n’oublie rien', cle);
    }
    // Ce que la maison vient de faire seule : annoncé juste avant, et fait dans la minute dite si rien ne l'en empêchait.
    // estNeuf : remis à l'instant par un fichier, personne n'a pu lire l'annonce.
    function arrive(sorte, qui, at, estEmpeche, estNeuf = false) {
        compter(`annoncé, arrivé : ${sorte}`);
        const cle = annonceDe(sorte, qui, at);
        // Une pause finit d'elle-même à l'instant dit : elle n'y est déjà plus.
        if (sorte !== 'pause' && !estNeuf && !annonce.has(cle)) contredit('ce qui arrive seul était annoncé', cle);
        if (Math.floor(t / MIN) !== Math.floor(at / MIN) && !estEmpeche) contredit('ce qui est annoncé arrive à la minute dite', cle);
    }

    // ---- Les alertes, comparées à ce que l'API a pu entendre
    // Une carte ou un capteur muet. dit : annoncé au journal, et pas encore fini ; vu : entendu en entier pour la dernière fois ;
    // ecoute : depuis, combien de temps l'API écoutait ; relances : ses démarrages depuis ; retour : répond sans trou depuis.
    const muets = Object.fromEntries([...Object.keys(LAMPES), ...Object.keys(CARTE_DE)].map((qui) => [qui, { dit: false, vu: null, ecoute: 0, relances: 0, retour: null }]));
    // Une pièce trop froide, trop chaude ou trop humide. tot, tard : depuis quand elle l'est, au plus tôt et au plus tard, selon ce qu'un trou a laissé savoir.
    const exces = Object.keys(CARTE_DE).flatMap((id) => Object.entries(EXCES).map(([nom, regle]) => (
        { id, nom, ...regle, dit: false, tot: null, tard: null, connu: 0, suite: null, retour: null })));
    // Une pièce qui se refroidit d'un coup. surs, possibles : les paliers { v, de, a } entendus sans trou, ceux que l'API connaît à coup sûr et ceux qu'elle connaît peut-être ;
    // tot, tard : la chute remarquée au plus tôt et au plus tard ; chaud : la fin de la chaleur d'avant ; bas : le plus froid depuis.
    const chutes = Object.keys(CARTE_DE).map((id) => ({ id, dit: false, surs: [], possibles: [], tot: null, tard: null, chaud: 0, bas: null, connu: 0, suite: null, retour: null }));
    // La serrure muette, le robot bloqué. vu : la dernière fois que tout allait, l'API écoutant ; ecoute, relances : comme plus haut ; retour : tout va depuis.
    const appareils = [
        { nom: 'Serrure', id: 'serrure', souci: 'ne répond plus', vaMal: () => serrure.muette },
        { nom: 'Robot aspirateur', id: 'robot', souci: 'bloqué', vaMal: () => robot.read().status === 'error' },
    ].map((appareil) => ({ ...appareil, dit: false, vu: null, ecoute: 0, relances: 0, retour: null }));
    let apiDepuis = 0;
    let alerteLue = 0;
    const alertesLues = () => [...api.Alerte.findAll(), ...api.Carte.findAll()];
    const alerteDe = (qui, kind, liste = alertesLues()) => liste.find((alerte) => alerte.kind === kind && (kind === 'card' ? alerte.card : alerte.id) === qui);
    const sorteDe = (qui) => (qui in LAMPES ? 'card' : 'silent');

    function entendre(qui) {
        const m = muets[qui];
        if (m.vu === null || t - m.vu > 6 * S) m.retour = t;
        Object.assign(m, { vu: t, ecoute: 0, relances: 0 });
    }
    // Ce qu'une carte vient de dire à l'API.
    function ecouterClimat(message) {
        entendre(message.card);
        for (const { id, temperature, humidity } of message.sensors) {
            if (temperature !== null && humidity !== null) entendre(id);
            for (const e of exces.filter((x) => x.id === id)) {
                const valeur = { temperature, humidity }[e.mesure];
                if (valeur === null) continue;
                const trou = t - e.connu;
                if (trou > 6 * S) e.suite = t;
                e.connu = t;
                // Dix minutes sans savoir, et le compte repart ; entre 8 et 12, les deux vont.
                if (!e.depasse(valeur) || trou > 12 * MIN) e.tot = null;
                if (!e.depasse(valeur) || trou > 8 * MIN) e.tard = null;
                if (e.depasse(valeur)) { e.tot ??= t; e.tard ??= t; }
                e.retour = e.estFini(valeur) ? e.retour ?? t : null;
            }
            if (temperature !== null) ecouterChute(chutes.find((c) => c.id === id), dixieme(temperature));
        }
    }
    // Les alertes « fenêtre peut-être ouverte » finies par une remontée : la courbe de la pièce doit montrer chacune, de son début à cet instant.
    const fenetresFinies = [];
    async function verifierFenetres() {
        for (const { id } of chutes) {
            const [notees, finies] = [await api.Fenetre.findOf({ card: CARTE_DE[id], id }, 0), fenetresFinies.filter((une) => une.id === id)];
            if (notees.length !== finies.length) contredit('la courbe montre chaque fenêtre restée ouverte, une seule fois', `${id} : ${notees.length} pour ${finies.length} alertes finies`);
            notees.forEach(({ from, to, high, low }, i) => {
                compter('fenêtre sur la courbe');
                const finie = finies[i];
                if (!(from < to && low < high) || (i > 0 && from < notees[i - 1].to)) contredit('les fenêtres d’une courbe se suivent', `${id}, ${new Date(from).toISOString()}`);
                if (finie && !(Math.abs(to - finie.a) <= S && (Number.isNaN(finie.depuis) || from === finie.depuis))) {
                    contredit('la courbe montre une fenêtre de la chute à la remontée', `${id}, ${new Date(from).toISOString()} → ${new Date(to).toISOString()}, alerte finie à ${new Date(finie.a).toISOString()}`);
                }
            });
        }
    }
    const oublierChute = (c) => Object.assign(c, { surs: [], possibles: [], tot: null, tard: null, bas: null, retour: null });
    const dixieme = (valeur) => Math.round(valeur * 10) / 10;
    // valeur : arrondie, comme l'API la garde.
    function ecouterChute(c, valeur) {
        const trou = t - c.connu;
        if (trou > 6 * S) c.suite = t;
        c.connu = t;
        for (const paliers of [c.surs, c.possibles]) {
            const dernier = paliers.at(-1);
            if (dernier?.v === valeur && t - dernier.a <= 6 * S && apiDepuis <= dernier.de) dernier.a = t;
            else paliers.push({ v: valeur, de: t, a: t });
            while (paliers[0].a < t - 32 * MIN) paliers.shift();
        }
        // Dix minutes sans savoir, et une chute pas encore annoncée repart ; entre 8 et 12, les deux vont.
        if (!c.dit && trou > 12 * MIN) c.tot = c.bas = null;
        if (!c.dit && trou > 8 * MIN) c.tard = null;
        if (c.bas !== null) {
            c.bas = Math.min(c.bas, valeur);
            if (dixieme(valeur - c.bas) >= CHUTE.remontee) {
                // Annoncée, c'est à l'API de le dire.
                if (c.dit) c.retour ??= t;
                else {
                    const estSure = c.tard !== null;
                    Object.assign(c, { surs: [], tot: null, tard: null, bas: null });
                    if (estSure) c.possibles = [];
                }
                return;
            }
        }
        const chute = (paliers) => paliers.length > 0 && valeur < CHUTE.bon && dixieme(Math.max(...paliers.map(({ v }) => v)) - valeur) >= CHUTE.baisse;
        if (c.tot === null && chute(c.possibles)) {
            const haut = Math.max(...c.possibles.map(({ v }) => v));
            Object.assign(c, { tot: t, bas: valeur, chaud: c.possibles.findLast(({ v }) => dixieme(haut - v) <= 0.5).a });
        }
        // Un redémarrage ne laisse que les points de cinq minutes, entiers.
        const connus = c.surs.filter(({ de, a: jusqua }) => jusqua - Math.max(de, t - 29 * MIN) >= (apiDepuis > de ? 10 * MIN + MARGE : 2 * MIN + MARGE));
        if (c.tot !== null && chute(connus)) c.tard ??= t;
    }
    function ligneChute(c, text, dit) {
        if (dit === CHUTE.debut) {
            compter(`alerte : ${dit}`);
            if (c.tot !== null && apiDepuis > c.tot) compter(`alerte malgré un redémarrage : ${dit}`);
            annoncer(c, text, true);
            if (c.tot === null || t - c.tot < CHUTE.attente - S) contredit('une alerte ne prévient pas à tort', text);
            const depuis = Date.parse(alerteDe(c.id, 'drop')?.since);
            c.depuis = depuis;
            if (c.tard !== null && c.tard - c.tot <= S && apiDepuis < c.chaud && !(Math.abs(depuis - c.chaud) <= MIN + MARGE)) contredit('une alerte dit depuis quand', text);
        } else if (dit === CHUTE.fin) {
            compter(`fin d’alerte : ${dit}`);
            annoncer(c, text, false);
            if (c.retour === null) contredit('une alerte ne finit qu’au retour', text);
            fenetresFinies.push({ id: c.id, a: t, depuis: c.depuis ?? NaN });
            oublierChute(c);
        }
    }
    function annoncer(suivie, qui, commence) {
        if (suivie.dit === commence) contredit(commence ? 'une alerte prévient une seule fois' : 'seule une alerte annoncée finit', qui);
        suivie.dit = commence;
    }
    function ligneAppareil(text) {
        const [nom, dit] = text.split(' : ');
        const a = appareils.find((x) => x.nom === nom);
        if (!a) return;
        const { attente, fin: finie } = SOUCIS[a.souci];
        if (dit === a.souci) {
            compter(`alerte : ${text}`);
            if (a.relances > 0) compter(`alerte malgré un redémarrage : ${text}`);
            annoncer(a, text, true);
            if (!a.vaMal() || t - a.vu < attente - LECTURE) contredit('une alerte ne prévient pas à tort', text);
            const depuis = Date.parse(api.Appareil.findAll().find(({ id }) => id === a.id)?.since);
            if (a.relances === 0 && !(Math.abs(depuis - a.vu) <= LECTURE)) contredit('une alerte dit depuis quand', text);
        } else if (dit === finie) {
            compter(`fin d’alerte : ${text}`);
            annoncer(a, text, false);
            if (a.vaMal()) contredit('une alerte ne finit qu’au retour', text);
        } else contredit('un appareil ne dit que ce qui lui arrive', text);
    }
    function surveillerAppareils(ecoule) {
        const liste = api.Appareil.findAll();
        for (const a of appareils) {
            if (a.vaMal()) {
                a.retour = null;
                a.ecoute += ecoule;
            } else Object.assign(a, { vu: t, ecoute: 0, relances: 0, retour: a.retour ?? t });
            if (liste.some(({ id, label }) => id === a.id && label === a.souci) !== a.dit) contredit('la page et le journal disent les mêmes alertes', a.nom);
            if (!a.dit && a.ecoute > SOUCIS[a.souci].attente + LECTURE + a.relances * (MIN + MARGE)) contredit('une alerte prévient à temps', a.nom);
            if (a.dit && a.retour !== null && t - Math.max(a.retour, apiDepuis) > LECTURE) contredit('une alerte finit au retour', a.nom);
        }
    }
    function ligneAlerte(text) {
        const [, carte, suite] = text.match(/^Carte « (.+) » : (.+)$/) ?? [];
        const [piece, dit] = carte ? [carte, suite] : text.split(' : ');
        if (!(piece in muets)) return;
        const m = muets[piece];
        if (['ne répond plus', 'capteur muet'].includes(dit)) {
            compter(`alerte : ${dit}`);
            if (m.relances > 0) compter(`alerte malgré un redémarrage : ${dit}`);
            annoncer(m, text, true);
            // Ni une coupure courte, ni un serveur qui vient à peine de revenir écouter.
            if (t - m.vu < 10 * MIN - S || m.ecoute < MIN - MARGE) contredit('une alerte ne prévient pas à tort', text);
            const depuis = Date.parse(alerteDe(piece, sorteDe(piece))?.since);
            if (m.relances === 0 && !(Math.abs(depuis - m.vu) <= MARGE)) contredit('une alerte dit depuis quand', text);
        } else if (['répond à nouveau', 'le capteur répond à nouveau'].includes(dit)) {
            compter(`fin d’alerte : ${dit}`);
            annoncer(m, text, false);
            if (t - m.vu > MARGE) contredit('une alerte ne finit qu’au retour', text);
        }
        for (const c of chutes) if (c.id === piece) ligneChute(c, text, dit);
        for (const e of exces.filter(({ id }) => id === piece)) {
            if (dit === e.debut) {
                compter(`alerte : ${dit}`);
                if (e.tot !== null && apiDepuis > e.tot) compter(`alerte malgré un redémarrage : ${dit}`);
                annoncer(e, text, true);
                if (e.tot === null || t - e.tot < 30 * MIN - S) contredit('une alerte ne prévient pas à tort', text);
                const depuis = Date.parse(alerteDe(piece, e.kind)?.since);
                if (e.tot !== null && !(depuis >= e.tot - S && depuis <= e.tard + MARGE)) contredit('une alerte dit depuis quand', text);
            } else if (dit === e.fin) {
                compter(`fin d’alerte : ${dit}`);
                annoncer(e, text, false);
                if (e.retour === null) contredit('une alerte ne finit qu’au retour', text);
            }
        }
    }
    function surveillerAlertes() {
        const ecoule = t - alerteLue;
        alerteLue = t;
        for (const m of Object.values(muets)) m.ecoute += ecoule;
        surveillerAppareils(ecoule);
        const liste = alertesLues();
        for (const [qui, m] of Object.entries(muets)) {
            if (m.vu === null) continue;
            if (Boolean(alerteDe(qui, sorteDe(qui), liste)) !== m.dit) contredit('la page et le journal disent les mêmes alertes', `${qui} : ${sorteDe(qui)}`);
            // Un redémarrage peut faire perdre une minute, pas davantage.
            if (!m.dit && m.ecoute > 10 * MIN + MARGE + m.relances * (MIN + MARGE) && t - apiDepuis > MIN + MARGE) contredit('une alerte prévient à temps', `${qui} muet`);
            if (m.dit && t - m.vu < 4 * S && t - m.retour > MARGE) contredit('une alerte finit au retour', `${qui} muet`);
        }
        for (const c of chutes) {
            const [estLue, qui] = [Boolean(alerteDe(c.id, 'drop', liste)), `${c.id} : ${CHUTE.debut}`];
            const estConnu = t - c.connu < 4 * S && t - c.suite > MARGE;
            if ((estLue && !c.dit) || (estConnu && c.dit && !estLue)) contredit('la page et le journal disent les mêmes alertes', qui);
            if (estLue && t - c.connu > 11 * MIN && muets[c.id].dit && t - apiDepuis > MARGE) contredit('une mesure perdue n’est plus affirmée', qui);
            if (estConnu && !c.dit && c.tard !== null && t - c.tard > CHUTE.attente + MARGE) contredit('une alerte prévient à temps', qui);
            if (estConnu && c.dit && c.retour !== null && t - c.retour > MARGE) contredit('une alerte finit au retour', qui);
        }
        for (const e of exces) {
            const estLue = Boolean(alerteDe(e.id, e.kind, liste));
            const estConnu = t - e.connu < 4 * S && t - e.suite > MARGE;
            if (estLue && !e.dit) contredit('la page et le journal disent les mêmes alertes', `${e.id} : ${e.debut}`);
            if (estConnu && e.dit && !estLue) contredit('la page et le journal disent les mêmes alertes', `${e.id} : ${e.debut}`);
            // Capteur muet : on ne sait plus.
            if (estLue && t - e.connu > 11 * MIN && muets[e.id].dit && t - apiDepuis > MARGE) contredit('une mesure perdue n’est plus affirmée', `${e.id} : ${e.debut}`);
            if (estConnu && !e.dit && e.tard !== null && t - e.tard > 30 * MIN + MARGE) contredit('une alerte prévient à temps', `${e.id} : ${e.debut}`);
            if (estConnu && e.dit && e.retour !== null && t - e.retour > MARGE) contredit('une alerte finit au retour', `${e.id} : ${e.debut}`);
        }
    }

    // ---- Quelqu'un pendant une absence
    function ecouterPassages(card) {
        if (!absence.active) return;
        for (const id of CAPTEURS[card]) {
            const p = passages[id];
            if (!present(id)) { p.vide = true; continue; }
            if (t - absence.depuis < SORTIR) { p.vide = false; continue; }
            if (!p.vide) continue;
            if (ignores.has(id)) { compter('passage d’un animal, pas écouté'); continue; }
            if (p.visite && t - p.visite.dernier < ENTRE_VISITES) { p.visite.dernier = t; continue; }
            if (p.visite) compter('autre visite dans la même pièce');
            p.visite = { debut: t, dernier: t, dite: false, vue: false };
            p.aDire.push(p.visite);
            compter('passage pendant une absence');
        }
    }
    function lignePassage(text, problem, at) {
        const id = text.startsWith('Quelqu\'un vu : ') && text.slice('Quelqu\'un vu : '.length);
        if (!id) return;
        const visite = passages[id].aDire.find(({ debut }) => debut === at?.getTime());
        if (!visite) return contredit('le journal ne parle que de vrais passages, à leur heure', `${text}, ${at && heure(at.getTime())}`);
        compter('passage au journal');
        if (visite.debut < apiDepuis) compter('passage au journal malgré un redémarrage');
        if (visite.dite) contredit('un passage est noté une seule fois', text);
        if ((visite.fin ?? t) - visite.debut < RENTRER) contredit('qui rentre a le temps de le dire', text);
        if (!problem) contredit('un passage est noté comme un problème', text);
        visite.dite = true;
    }
    function surveillerPassages() {
        const liste = new Map(api.Passage.findAll().map((un) => [un.id, un]));
        for (const [id, p] of Object.entries(passages)) {
            const [{ visite }, lue] = [p, liste.get(id)];
            if (Boolean(lue) !== Boolean(visite && !visite.vue)) contredit('la page montre ceux qui sont passés, et eux seuls', id);
            // Un redémarrage peut faire perdre une minute sur la fin d'une visite, pas sur son début.
            else if (lue && Date.parse(lue.since) !== visite.debut) contredit('la page dit quand quelqu’un est passé', id);
            else if (lue?.until && Math.abs(Date.parse(lue.until) - visite.dernier) > MIN + MARGE) contredit('la page dit quand quelqu’un est passé', `${id}, la dernière fois`);
            else if (lue?.until && calme(t - MARGE, 'api', CARTE_DE[id]) && present(id) && entendu[id].present && t - visite.dernier < 4 * S) contredit('la page dit si quelqu’un est là', id);
            for (const une of p.aDire) if (!une.dite && (une.fin ?? t) - une.debut >= RENTRER + MARGE && t - apiDepuis > MARGE) contredit('un passage finit au journal', id);
            p.aDire = p.aDire.filter((une) => !une.dite && !une.fin);
        }
    }
    // Rentré, ou reparti : chaque visite de cette absence est jugée une dernière fois.
    function finirPassages() {
        for (const p of Object.values(passages)) {
            for (const une of p.aDire) une.fin = t;
            if (p.aDire.some(({ debut }) => t - debut < RENTRER)) compter('rentré, et rien au journal');
            Object.assign(p, { vide: false, visite: null });
        }
    }

    // ---- Les prises et leurs règles, d'après ce que l'API a pu entendre
    // peut : la règle demande peut-être sa prise ; sur : elle la demande à coup sûr. Entre les deux, un trou ou un redémarrage a pu décaler le compte.
    // haut, bas : depuis quand la mesure dit « trop », ou « plus trop », au plus tôt et au plus tard.
    const personne = { peut: false, sur: false, plusDepuis: 0, surDepuis: Infinity, haut: { tot: null, tard: null }, bas: { tot: null, tard: null } };
    const airs = AIRS_DE_BASE.map((regle) => ({ ...regle, isEnabled: true, valeur: null, connu: 0, reprise: 0, ...structuredClone(personne) }));
    // par : qui l'a allumée (« main », « règle », les deux si on ne peut pas savoir) ; dite : la maison a dit qu'elle l'éteignait ;
    // refus : éteinte par quelqu'un, l'API l'a vu ; peutEtreRefus : elle a pu le voir ; demandeeA : la dernière fois qu'une règle a pu la demander.
    const suiviPrises = Object.fromEntries(clesPrises.map((cle) => [cle, { par: new Set(), change: 0, dite: 0, ordre: { at: 0 }, geste: 0, coupure: 0, refus: false, refusA: 0, peutEtreRefus: false, demandeeA: 0, oubliDite: false, oubliDe: 0 }]));
    const airsDe = (cle) => airs.filter(({ plug, isEnabled }) => isEnabled && nomDe(plug) === cle);
    const piecesDe = (cle) => new Set([vraiePrise(cle).room.toLowerCase(), ...airsDe(cle).map(({ sensor }) => sensor.id)]);
    const priseEnPause = (cle, at = t) => [...piecesDe(cle)].some((id) => at >= pauses[id].debut && at < pauses[id].jusqua);
    const pauseRecente = (cle, duree) => [...piecesDe(cle)].some((id) => pauses[id].debut <= t && pauses[id].jusqua > t - duree);
    const noter = (compte, estVrai, trou) => {
        if (!estVrai) return void Object.assign(compte, { tot: null, tard: null });
        compte.tot ??= t;
        if (trou > 4 * S) compte.tard = null;
        compte.tard ??= t;
    };
    function ecouterAir({ card: sa, sensors }) {
        for (const a of airs) {
            const valeur = a.sensor.card === sa ? sensors.find(({ id }) => id === a.sensor.id)?.[a.measure] ?? null : null;
            if (valeur === null) continue;
            const trou = t - a.connu;
            Object.assign(a, { valeur, connu: t });
            noter(a.haut, valeur > a.above, trou);
            noter(a.bas, valeur <= a.above - RECUL[a.measure], trou);
        }
    }
    function jugerAir() {
        for (const a of airs) {
            const { peut, sur } = a;
            const depuis = (at) => (at === null ? -1 : t - at);
            const muetDepuis = t - a.connu;
            if (!a.isEnabled) Object.assign(a, { peut: false, sur: false });
            else {
                if (depuis(a.haut.tot) >= TENUE - S) a.peut = true;
                if (muetDepuis <= 4 * S && depuis(a.haut.tard) >= TENUE + MARGE) a.sur = true;
                if (depuis(a.bas.tot) >= TENUE - S || muetDepuis >= SILENCE - S) a.sur = false;
                // Un silence commencé avant un redémarrage compte, avec une minute pour laisser revenir la carte.
                if ((muetDepuis <= 4 * S && depuis(a.bas.tard) >= TENUE + MARGE) || (api && t - Math.max(a.connu, a.reprise) > SILENCE + MARGE && t - apiDepuis > MIN + MARGE)) a.peut = false;
            }
            if (peut && !a.peut) a.plusDepuis = t;
            if (a.sur && !sur) a.surDepuis = t;
        }
        for (const cle of clesPrises) {
            const vu = suiviPrises[cle];
            if (absence.active || !airsDe(cle).some(({ sur }) => sur)) vu.refus = false;
            if (airsDe(cle).some(({ peut }) => peut)) vu.demandeeA = t;
            if (t - vu.demandeeA > SUITE && calme(t - SUITE, 'api', lampe(cle).card)) vu.peutEtreRefus = false;
        }
    }
    // Une ambiance vient de lui dire de s'éteindre : pour la maison, c'est comme si quelqu'un l'avait fait.
    function arreterPrise(cle) {
        Object.assign(suiviPrises[cle], { ordre: { at: t, isActive: false, parAmbiance: true }, peutEtreRefus: true });
    }
    // Un horaire a lancé une ambiance qui l'éteint : tout de suite, ou au retour de sa carte dans les dix minutes. Allumée depuis avant, elle ne tourne plus.
    function attendrePrise(e, cle, text) {
        const [vu, at, sa] = [suiviPrises[cle], t, lampe(cle).card];
        // Changée pendant la panne : l'API croit à un geste, et la laisse.
        const debut = pannes.findLast(({ qui, fin }) => qui === sa && fin > at - SUITE)?.debut ?? at;
        if (!vraiePrise(cle).isActive || vu.change >= debut - SUITE) return;
        const { change } = vu;
        compter(enPanne(sa) ? 'prise à éteindre au retour' : 'prise à éteindre à l’heure');
        const suivre = () => {
            if (vu.change !== change || vu.voulueA >= at || absence.depuis >= at - SUITE || e.estAbandonne || t > e.at + RETARD - SUITE) return;
            if (!calme(t - SUITE - 5 * S, 'api', sa)) return void verifs.push({ at: t + S, faire: suivre });
            contredit('une ambiance éteint ses prises', `${text} : ${cle}`);
        };
        verifs.push({ at: at + SUITE, faire: suivre });
    }
    // Une règle demande cette prise, et la dernière mesure ne dit pas déjà le contraire.
    const demandee = (cle) => (!priseEnPause(cle) || !priseEnPause(cle, t - SUITE)) && airs.some((a) => nomDe(a.plug) === cle && (a.peut || t - a.plusDepuis <= SUITE)
        && t - a.connu <= 5 * S + SUITE && (a.bas.tot === null || t - a.bas.tot <= SUITE));
    function changementPrise(cle, avant, apres) {
        if (avant === apres) return;
        const vu = suiviPrises[cle];
        const estMain = vu.ordre.isActive === apres && t - vu.ordre.at <= SUITE;
        if (apres) {
            const parRegle = demandee(cle) && !(absence.active && t - absence.depuis > SUITE);
            const raisons = [...(estMain ? ['main'] : []), ...(parRegle ? ['règle'] : [])];
            dire(`${cle} allumée par la maison (${raisons.join(', ') || 'personne'})`);
            if (raisons.length === 0) contredit('une prise ne s’allume pas sans raison', cle);
            if (!estMain && vu.refus && (t - vu.refusA > SUITE || calme(vu.refusA, 'api', lampe(cle).card))) contredit('une prise éteinte à la main ne repart qu’à la fois suivante', cle);
            for (const raison of raisons) compter(`prise allumée : ${raison}`);
            Object.assign(vu, { par: new Set(raisons), change: t, refus: false });
            return;
        }
        const estDite = vu.dite >= vu.change;
        // La carte coupe seule, dix secondes après l'heure dite, quand elle n'a pas pu joindre l'API : ce qu'elle n'a pas appris (annulée, remplacée) ne compte pas.
        const parCarte = !estMain && !estDite && minuteriesPrises.some((m) => m.cle === cle && t >= m.at + 10 * S && t <= m.at + 10 * S + SUITE
            && !calme(Math.min(m.at, m.finieA ?? m.at) - SUITE, 'api', lampe(cle).card));
        dire(`${cle} éteinte par la maison (${estMain ? 'main' : estDite ? 'dite' : parCarte ? 'sa carte seule' : 'personne'})`);
        // Un geste pendant une panne : la maison ne l'a pas vu, elle finit ce qu'elle avait commencé.
        if (!estMain && !estDite && !parCarte && calme(vu.change - SUITE, 'api', lampe(cle).card)) contredit('une prise ne s’éteint pas sans raison', `${cle}, allumée par ${[...vu.par].join(', ')}`);
        // Une minuterie est la volonté de quelqu'un : la règle ne la relance pas non plus.
        if (estMain || (estDite && vu.pourquoi === 'minuterie')) refuser(cle);
        // Rendue à la maison, l'API en fait un geste ; muette trop longtemps, elle ne l'a pas su.
        if (parCarte) vu.peutEtreRefus = true;
        compter(`prise éteinte : ${parCarte ? 'sa carte seule' : !estMain ? vu.pourquoi : vu.ordre.parAmbiance ? 'ambiance' : 'main'}`);
        Object.assign(vu, { par: new Set(), change: t });
    }
    // Éteinte par quelqu'un. Vue allumée, puis éteinte, sans panne autour : l'API le sait, tant qu'une règle demande la prise.
    function refuser(cle) {
        const vu = suiviPrises[cle];
        const [at, sa] = [t, lampe(cle).card];
        vu.peutEtreRefus = true;
        if (vu.par.size === 0 || t - vu.change <= SUITE || absence.active || !calme(t - 17 * S, 'api', sa) || !airsDe(cle).some(({ sur, surDepuis }) => sur && surDepuis < t)) return;
        Object.assign(vu, { refus: true, refusA: at });
        compter('prise éteinte à la main, encore demandée');
        verifs.push({ at: at + SUITE, faire: () => { if (vu.refusA === at && !calme(at, 'api', sa)) vu.refus = false; } });
    }
    function lignePrise(text, how) {
        const [verbe, nom] = text.split(' : ');
        const cle = clesPrises.find((c) => vraiePrise(c).name === nom);
        if (!cle || !['Allumé', 'Éteint'].includes(verbe)) return;
        const vu = suiviPrises[cle];
        const estAllumee = vraiePrise(cle).isActive;
        if (verbe === 'Allumé') {
            compter('prise dite allumée');
            vu.diteAllumeeA = t;
            // Le bouton dans la même seconde que l'ordre : elle est à la règle aussi.
            if (estAllumee && t - vu.geste <= S) vu.par.add('règle');
            else if (estAllumee) contredit('le journal ne dit que ce qui change', text);
            if (!demandee(cle)) contredit('une prise ne s’allume pas sans raison', `${text}, au journal`);
            return;
        }
        if (!estAllumee && !(vu.par.size === 0 && demandee(cle))) contredit('le journal ne dit que ce qui change', text);
        vu.dite = t;
        vu.pourquoi = how === 'Au départ' ? 'départ' : how.startsWith('Minuterie de ') ? 'minuterie' : 'règle';
        if (vu.pourquoi === 'minuterie') {
            const m = minuteriesPrises.find((une) => une.cle === cle && how === `Minuterie de ${une.minutes} min` && t >= une.at && t <= une.at + RETARD);
            if (!m) return void contredit('une minuterie éteint à l’heure', text);
            // Un redémarrage pendant l'arrêt peut le lui faire dire deux fois.
            if (!m.vivante && calme(m.at - 10 * S, 'api')) contredit('une minuterie n’éteint qu’une fois', text);
            vu.peutEtreRefus = true;
            arrive('minuterie', `prise ${cle}`, m.at, !calme(m.at - 10 * S, 'api', lampe(cle).card));
            return;
        }
        if (how === 'Au départ') {
            const estVisiteur = vu.par.has('main') && vu.change > absence.depuis + SUITE && calme(absence.depuis - SUITE, 'api', lampe(cle).card);
            if (!absence.active || estVisiteur) contredit('une prise ne s’éteint pas sans raison', `${text}, au départ`);
            return;
        }
        if (how.includes('plus aucune mesure')) compter('prise éteinte : capteur muet');
        if (!vu.par.has('règle')) contredit('une prise allumée à la main le reste', cle);
        if (airsDe(cle).some(({ sur }) => sur)) contredit('une prise tourne tant qu’une règle la demande', cle);
        if (priseEnPause(cle) && priseEnPause(cle, t - SUITE)) contredit('une pause laisse la prise comme elle est', cle);
    }
    // Allumée par quelqu'un et toujours en marche deux heures après : prévenir, une fois, sans y toucher.
    function ligneOubli(text) {
        const [qui, dit] = text.split(' : ');
        const cle = clesPrises.find((c) => `${vraiePrise(c).name} (${vraiePrise(c).room})` === qui);
        if (!cle) return;
        const vu = suiviPrises[cle];
        const commence = dit === 'toujours en marche';
        if (!commence && dit !== "à l'arrêt") return void contredit('le journal ne dit que ce qui change', text);
        compter(commence ? 'prise oubliée' : 'prise oubliée, arrêtée');
        if (vu.oubliDite === commence) contredit(commence ? 'une prise oubliée prévient une seule fois' : 'seule une prise dite oubliée s’arrête', text);
        vu.oubliDite = commence;
        // Un changement pendant une panne, l'API ne l'a pas vu.
        const estVu = vu.juge === vu.change && vu.estVue;
        if (!commence) {
            if (estVu && vraiePrise(cle).isActive && t - vu.change > SUITE) contredit('une prise oubliée finit une fois arrêtée', text);
            return;
        }
        vu.oubliDe = vu.change;
        if (apiDepuis > vu.change) compter('prise oubliée malgré un redémarrage');
        if (pannes.some((p) => p.qui === lampe(cle).card && p.debut > vu.change)) compter('prise oubliée malgré une carte muette');
        if (!estVu) return;
        if (!vraiePrise(cle).isActive || !vu.par.has('main') || t - vu.change < PRISE_OUBLIEE * H - S) contredit('une prise oubliée ne prévient pas à tort', text);
        const depuis = Date.parse(api.Oubli.findAll().find((alerte) => nomDe(alerte) === cle)?.since);
        if (!(Math.abs(depuis - vu.change) <= 20 * S)) contredit('une prise oubliée dit depuis quand', text);
    }
    function verifierOubli(cle) {
        const vu = suiviPrises[cle];
        const { isActive } = vraiePrise(cle);
        const estLue = api.Oubli.findAll().some((alerte) => nomDe(alerte) === cle);
        if (estLue !== vu.oubliDite) contredit('la page et le journal disent les mêmes prises oubliées', cle);
        if (!isActive && estLue && t - vu.change > 20 * S) contredit('une prise oubliée finit une fois arrêtée', cle);
        if (isActive && !estLue && vu.juge === vu.change && vu.estVue && vu.par.size === 1 && vu.par.has('main') && t - vu.change > PRISE_OUBLIEE * H + 20 * S) {
            contredit('une prise oubliée prévient à temps', cle);
        }
    }
    // Ce que la page Lumos en dit : qui l'a allumée, et depuis quand.
    function verifierPourquoi(cle) {
        const vu = suiviPrises[cle];
        if (vu.juge !== vu.change) return;
        const { running } = api.Air.explain(api.Prise.findAll().find((prise) => nomDe(prise) === cle));
        if (!vraiePrise(cle).isActive) {
            if (running) contredit('une prise à l’arrêt ne dit pas pourquoi elle tourne', cle);
            return;
        }
        if (!running) return void contredit('une prise qui tourne dit pourquoi', cle);
        if (!vu.estVue) return;
        compter('prise qui dit pourquoi elle tourne');
        if (vu.par.size === 1 && vu.par.has('règle') !== (running.by === 'rule')) contredit('une prise dit qui l’a allumée', `${cle} : ${running.by} au lieu de ${[...vu.par]}`);
        if (running.minutes === null || Math.abs(running.minutes - (t - vu.change) / MIN) > 1.5) contredit('une prise dit depuis quand elle tourne', `${cle} : ${running.minutes} min au lieu de ${(t - vu.change) / MIN}`);
    }
    // Les courbes de la page Capteurs : chaque allumage et chaque arrêt vus par l'API y sont, à l'heure, redémarrages compris.
    const changementsVus = [];
    async function verifierMarches() {
        for (const cle of clesPrises) {
            const { runs } = (await api.Marche.findInRoom(vraiePrise(cle).room, 0)).find((prise) => nomDe(prise) === cle);
            runs.forEach((run, i) => {
                if (run.from > run.to || (i > 0 && run.from < runs[i - 1].to)) contredit('les marches d’une prise se suivent', `${cle}, ${run.from}`);
            });
            for (const { at, isActive } of changementsVus.filter((un) => un.cle === cle)) {
                compter(isActive ? 'marche commencée' : 'marche finie');
                if (!runs.some((run) => Math.abs(Date.parse(isActive ? run.from : run.to) - at) <= 20 * S)) {
                    contredit('les courbes disent quand une prise a tourné', `${cle} ${isActive ? 'allumée' : 'éteinte'} à ${new Date(at).toISOString()}`);
                }
            }
        }
    }
    function surveillerPrises() {
        jugerAir();
        for (const cle of clesPrises) {
            const [vu, sa, { isActive }] = [suiviPrises[cle], lampe(cle).card, vraiePrise(cle)];
            // L'API a-t-elle vu ce changement ? Un redémarrage après lui ne doit rien lui faire oublier.
            if (vu.juge !== vu.change && t - vu.change >= 20 * S) {
                Object.assign(vu, { juge: vu.change, estVue: calme(vu.change - 20 * S, 'api', sa) });
                if (vu.estVue && vu.change > 0) changementsVus.push({ cle, at: vu.change, isActive });
            }
            if (!calme(t - 20 * S, 'api', sa)) continue;
            verifierPourquoi(cle);
            verifierOubli(cle);
            if (absence.active) {
                if (isActive && t - absence.depuis > 20 * S && !(vu.par.has('main') && vu.change >= absence.depuis)) contredit('pendant l’absence, les prises sont éteintes', cle);
                continue;
            }
            if (t - absence.finie <= 20 * S || pauseRecente(cle, 20 * S)) continue;
            const siennes = airsDe(cle);
            if (isActive && vu.par.size === 1 && vu.par.has('règle') && t - vu.demandeeA > 20 * S) {
                contredit('une prise ne reste pas allumée quand plus rien ne la demande', cle);
            }
            if (!isActive && !vu.peutEtreRefus && siennes.some((a) => a.sur && t - a.surDepuis > 20 * S && a.bas.tot === null && calme(t - 20 * S, a.sensor.card)
                && t - a.connu <= 4 * S)) contredit('une pièce qui passe le seuil lance sa prise', cle);
        }
    }

    // Une ligne du journal de la maison.
    function ligne({ text, how, problem, at }) {
        dire(`journal : ${text} | ${how}${problem ? ` | ${problem}` : ''}`);
        ligneAlerte(text);
        ligneAppareil(text);
        lignePrise(text, how);
        ligneOubli(text);
        lignePassage(text, problem, at);
        if (how?.startsWith('Horaire : ')) {
            const e = echeances.find(({ horaire, at }) => horaire && `Horaire : ${api.Soleil.textOf(horaire.time)}` === how && t >= at && t <= at + RETARD + MIN);
            if (text.includes('rattrapée')) {
                compter('lampe rattrapée');
                if (!e || e.lancements === 0) contredit('un horaire ne rattrape que ce qu’il a lancé', text);
                if (absence.active && t - absence.depuis > SUITE) contredit('un horaire se tait pendant l’absence', text);
                const noms = text.split(' : ')[1].split(', ');
                for (const l of e ? lampesDe(e) : []) if (noms.includes(vraie(nomDe(l)).name)) choisir(nomDe(l), l);
                for (const p of e ? prisesDe(e) : []) {
                    if (!noms.includes(vraiePrise(nomDe(p)).name)) continue;
                    compter('prise rattrapée');
                    arreterPrise(nomDe(p));
                }
                return;
            }
            if (e && text.includes('pas lancé')) e.estRefuse = true;
            // Une ambiance dont aucune lampe ne répond est lancée quand même : ses lampes suivront. Le robot, lui, réessaie.
            if (!/ lancée?(,|$)/.test(text) || (text.includes('pas lancé') && !(text.startsWith('Ambiance') && problem.includes('joignable')))) return;
            if (!e) {
                // L'heure de la ronde passe deux fois à l'heure d'hiver : manquée au premier passage, elle part au second.
                const second = echeances.find(({ horaire, at, lancements }) => horaire?.time === ronde && how.endsWith(ronde) && lancements === 0
                    && t >= at + H && t <= at + H + RETARD + MIN && api.Clock.momentOf(at) === api.Clock.momentOf(at + H));
                if (second) {
                    Object.assign(second, { at: second.at + H, lancements: 1 });
                    arrive('horaire', quiDe(second.horaire), second.at, second.estRefuse || !calme(second.at - 10 * S, 'api'));
                }
                else contredit('un horaire part à son heure', text);
                return;
            }
            compter('horaire lancé');
            arrive('horaire', quiDe(e.horaire), e.at, e.estRefuse || !calme(e.at - 10 * S, 'api'));
            if (++e.lancements > 1) contredit('un horaire ne part qu’une fois', text);
            if (absence.active && t - absence.depuis > SUITE) contredit('un horaire se tait pendant l’absence', text);
            if (problem?.includes('Pas réglé') && calme(t - SUITE, 'bas', 'haut')) contredit('un horaire règle toutes les lampes joignables', `${text} : ${problem}`);
            e.lampes = structuredClone(lampesDe(e));
            e.prises = structuredClone(prisesDe(e));
            for (const p of e.prises) {
                attendrePrise(e, nomDe(p), text);
                if (api.Lumos.isCardOnline(p.card)) arreterPrise(nomDe(p));
            }
            for (const l of e.lampes) {
                const cle = `${l.card}/${l.id}`;
                gener(cle);
                if (!enPanne(l.card)) choisir(cle, l);
                else if (l.isActive && vraie(cle).isActive) suivi[cle].par.add('horaire');
                if (e.horaire && (enPanne(l.card) || !calme(t - SUITE, l.card))) attendreRetour(e, cle, l, text);
                verifs.push({ at: t + SUITE, faire: (at = e.vuA) => {
                    if (!calme(at - SUITE, 'api', l.card) || absence.depuis >= at || suivi[cle].geste >= at || entendu.salon.arrivee >= at || entendu.couloir.arrivee >= at || entendu.chambre.arrivee >= at) return;
                    // Un réveil qui commence à la même seconde passe devant : mieux vaut une lampe allumée qu'un réveil manqué.
                    if (echeances.some((x) => x.reveil && `${x.reveil.lamp.card}/${x.reveil.lamp.id}` === cle && Math.abs(x.debut - at) <= SUITE)) return;
                    if (vraie(cle).isActive !== l.isActive) contredit('un horaire est suivi', `${text} : ${cle}`);
                } });
            }
            e.vuA = t;
        } else if (how?.startsWith('Réveil : ')) {
            const possibles = echeances.filter(({ reveil, debut, at }) => reveil && how === `Réveil : ${reveil.time}` && t >= debut
                // L'API arrêtée longtemps ne dit qu'à son retour qu'il est raté.
                && t <= at + (text.includes('raté') ? 12 * H : RETARD + MIN));
            // Retiré par un fichier puis remis par un autre le même matin : c'est du second qu'on parle.
            const e = possibles.find(({ estRetire }) => !estRetire) ?? possibles[0];
            if (!e) return contredit('un réveil commence à son heure', text);
            if (text.includes('raté')) {
                compter('réveil raté');
                if (calme(e.at - S, 'api', e.reveil.lamp.card)) contredit('un réveil ne rate pas sans panne', text);
                e.finiA = t;
            } else {
                compter('réveil commencé');
                if (++e.lancements > 1) contredit('un réveil ne commence qu’une fois', text);
                suivi[nomDe(e.reveil.lamp)].aCouper = 0;
                arrive('reveil', quiReveil(e.reveil), e.debut, e.remisA || !calme(e.debut - 10 * S, 'api', e.reveil.lamp.card), e.remisA === t);
            }
        } else if (text.startsWith('Réveil en lumière arrêté')) {
            const e = echeances.find((x) => x.reveil && t >= x.debut && t <= x.at + RETARD && text.endsWith(vraie(`${x.reveil.lamp.card}/${x.reveil.lamp.id}`).name));
            compter('réveil arrêté');
            // Un instant après : le journal parle avant que la lampe ait changé (une minuterie, par exemple).
            if (e) verifs.push({ at: t + SUITE, faire: () => { if (!e.gene) contredit('un réveil ne s’arrête que si on touche à la lampe', text); } });
            if (e) e.finiA = t;
        } else if (text.startsWith('Éteint : ') && how?.startsWith('Minuterie de ') && !clesPrises.some((cle) => text === `Éteint : ${vraiePrise(cle).name}`)) {
            const noms = text.slice('Éteint : '.length).split(', ');
            const m = minuteries.find(({ minutes, at, cles: siennes }) => how === `Minuterie de ${minutes} min` && t >= at && t <= at + RETARD
                && noms.every((nom) => siennes.some((cle) => vraie(cle).name === nom)));
            if (m) arrive('minuterie', m.qui, m.at, !calme(m.at - 10 * S, 'api', ...m.cles.map((cle) => lampe(cle).card)));
            else contredit('une minuterie éteint à l’heure', text);
            // Une autre minuterie qui l'attendait aussi n'a peut-être plus rien à éteindre.
            for (const cle of m?.cles ?? []) if (noms.includes(vraie(cle).name)) suivi[cle].minutee = t;
        } else if (text.startsWith('Pause des règles finie : ')) {
            const id = text.slice('Pause des règles finie : '.length).toLowerCase();
            arrive('pause', id, pauses[id].jusqua, !calme(pauses[id].jusqua - 10 * S, 'api'));
        } else if (text === 'Robot aspirateur lancé' && how === 'Au départ') {
            if (++absence.robots > 1) contredit('le robot part une fois par absence', heure(absence.depuis));
        }
    }

    // Ce que l'API vient d'entendre des capteurs.
    function ecouter(card) {
        for (const id of CAPTEURS[card]) {
            const su = entendu[id];
            const ici = present(id);
            if (ici && su.present === false) arriver(id, su);
            // Vide depuis la dernière fois que l'API y a entendu quelqu'un ; après un redémarrage, depuis qu'elle réécoute.
            if (ici || (su.present !== false && su.relu)) su.vide = t;
            su.relu = false;
            su.present = ici;
        }
    }
    function arriver(id, su) {
        const vide = t - su.vide;
        su.arrivee = t;
        for (const cle of cles) {
            const vu = suivi[cle];
            const regle = reglesDe(cle).find((r) => r.sensor.id === id && dansSesHeures(r));
            const pannePossible = !calme(t - 70 * S, 'api', card(id), lampe(cle).card);
            if (!regle || enPause(id) || pannePossible || absence.active || t - absence.finie < 20 * S) continue;
            if (vraie(cle).isActive || t - vu.change < 15 * S || t - vu.ordre.at < 15 * S || vide < regle.offAfterMinutes * MIN + 5 * S) continue;
            if (horaireEnCours(cle, false)) continue;
            const at = t;
            verifs.push({ at: t + SUITE, faire: () => {
                if (vraie(cle).isActive || vu.change >= at || !calme(at, 'api', lampe(cle).card) || absence.depuis >= at) return;
                contredit('entrer dans une pièce vide l’allume', cle);
            } });
        }
    }
    const card = (id) => CARTE_DE[id];

    // À chaque pas : ce qui doit être vrai en permanence.
    function surveiller() {
        for (let i = verifs.length - 1; i >= 0; i--) if (verifs[i].at <= t) verifs.splice(i, 1)[0].faire();
        if (!api) return;
        for (const [id, pause] of Object.entries(pauses)) {
            if (enPause(id) || pause.estVue) pause.fin = t;
            pause.estVue = enPause(id);
        }
        for (const cle of cles) {
            const vu = suivi[cle];
            const vrai = vraie(cle);
            const sa = lampe(cle).card;
            const estCalme = calme(t - 17 * S, 'api', sa);
            if (vu.estRendue) vu.aRendre = false;
            // Une règle éteint ce qu'elle a allumé.
            if (vrai.isActive && vu.par.has('règle') && vu.par.size === 1 && !absence.active) {
                const mises = eteignent(cle).map(({ sensor, offAfterMinutes }) => (entendu[sensor.id].present === false && !enPause(sensor.id) ? libre(sensor.id) + offAfterMinutes * MIN : Infinity));
                if (t > Math.max(vu.regleA, ...mises) + 20 * S && calme(t - 20 * S, 'api', 'bas', 'haut')) contredit('une règle éteint ce qu’elle a allumé', cle);
            }
            // Ce que la présence simulée a allumé ne reste pas après le retour.
            if (vrai.isActive && vu.par.has('absence') && vu.par.size === 1 && !absence.active && t - Math.max(absence.finie, vu.regleA) > 15 * MIN && pieceVide(cle, 20 * S)
                && calme(t - 15 * MIN, 'api', 'bas', 'haut')) {
                contredit('la lampe de la présence simulée s’éteint après le retour', cle);
            }
            // Sans règle, elle n'attend personne : éteinte dès que l'API et sa carte se parlent.
            if (vrai.isActive && vu.aRendre && vu.par.size === 1 && vu.par.has('absence') && eteignent(cle).length === 0 && t - Math.max(absence.finie, vu.regleA) > 20 * S && t - absence.finie < OUBLI
                && calme(t - 20 * S, 'api', sa)) {
                contredit('la lampe de la présence simulée s’éteint au retour de sa carte', cle);
            }
            // Son réveil retiré ou déplacé par un fichier pendant la montée : rien d'autre ne l'éteindrait.
            if (vrai.isActive && vu.aCouper && vu.par.size === 1 && vu.par.has('réveil') && vu.geste < vu.aCouper && t - vu.aCouper > 20 * S && t - vu.aCouper < OUBLI
                && calme(t - 20 * S, 'api', sa)) contredit('la lampe d’un réveil retiré s’éteint', cle);
            // Éteinte, elle a retrouvé ce que l'habitant avait choisi.
            if (!vrai.isActive && t - vu.change > 17 * S && estCalme && !absence.active && t - absence.finie > 17 * S && t - Math.max(vu.ordre.at, vu.goutA ?? 0) > 17 * S) {
                vu.gout ??= { brightness: vrai.brightness, color: vrai.color };
                for (const nom of ['brightness', 'color']) {
                    if (vu.gout[nom] !== undefined && vu.gout[nom] !== vrai[nom]) {
                        contredit('une lampe éteinte retrouve les réglages choisis', `${cle} : ${nom} ${vrai[nom]} au lieu de ${vu.gout[nom]}`);
                        vu.gout = null;
                        break;
                    }
                }
            }
            if (absence.active && t - absence.depuis > 20 * S && estCalme && vrai.isActive && !enSoiree()
                && !(vu.par.has('main') && vu.change >= absence.depuis)) {
                contredit('pendant l’absence, tout est éteint', `${cle}, allumée par ${[...vu.par].join(', ')}`);
            }
        }
        surveillerAbsence();
        surveillerEcheances();
        surveillerMinuteries();
        surveillerMinuteriesPrises();
        surveillerAlertes();
        surveillerPassages();
        surveillerPrises();
        if (t < agiteJusqua || Math.floor(t / MIN) !== minuteLue) lireAnnonce();
    }

    function surveillerAbsence() {
        if (!absence.active) return;
        const { minute } = api.Clock.houseTime(t);
        const allumees = cles.filter((cle) => vraie(cle).isActive && suivi[cle].par.has('absence') && suivi[cle].par.size === 1);
        if (allumees.length > 1 && calme(t - 17 * S, 'api', 'bas', 'haut')) contredit('une seule lampe simulée à la fois', allumees.join(', '));
        // Éteinte par quelqu'un ou une coupure, elle le reste jusqu'à ce que le sort tombe sur une autre : la même peut sortir deux fois.
        const touchee = cles.some((cle) => Math.max(suivi[cle].geste, suivi[cle].coupure) > t - 5 * H);
        if (minute >= 18 * 60 + 46 && minute < 22 * 60 + 29 && t > absence.depuis + 16 * MIN && calme(t - 60 * S, 'api') && calme(t - 41 * MIN, 'bas', 'haut')
            && !touchee && !cles.some((cle) => vraie(cle).isActive)) contredit('la soirée simulée garde une lampe allumée', '');
        if (!serrure.isLocked && t - Math.max(absence.depuis, serrure.ouverteA, serrure.parleDepuis) > 25 * S && serrure.ouverteA < absence.depuis
            && !serrure.muette && calme(t - 25 * S, 'api')) contredit('la porte se verrouille au départ', '');
    }

    function surveillerEcheances() {
        for (const e of echeances) {
            if (t < (e.debut ?? e.at) - S || t > e.at + RETARD + 2 * MIN) continue;
            if (e.reveil) {
                const cle = `${e.reveil.lamp.card}/${e.reveil.lamp.id}`;
                const sa = e.reveil.lamp.card;
                // Déjà allumée quand il aurait commencé : il la laisse.
                if (absence.active || (vraie(cle).isActive && e.lancements === 0)) e.gene ??= t;
                if (t >= e.at + 17 * S && !e.juge) {
                    e.juge = true;
                    // Commencé après la panne, il finit à l'heure.
                    if (e.gene || !calme(e.at - 60 * S, 'api', sa)) continue;
                    compter('réveil jugé');
                    if (!vraie(cle).isActive || vraie(cle).brightness !== e.reveil.brightness) {
                        contredit('un réveil arrive à l’heure', `${e.reveil.time}, ${cle} : ${vraie(cle).isActive ? vraie(cle).brightness : 'éteinte'}`);
                    }
                }
                continue;
            }
            const besoin = e.horaire.action === 'robot' ? ['api'] : ['api', 'bas', 'haut'];
            // Passé pendant l'absence, il ne se rattrape pas au retour.
            if (absence.active && t >= e.at) e.juge = true;
            const possible = calme(Math.max(e.at, t - 45 * S), ...besoin) && !absence.active && !(e.horaire.action === 'robot' && robot.capot);
            if (!possible) e.possibleDepuis = null;
            else e.possibleDepuis ??= Math.max(e.at, t);
            if (t < e.at + RETARD && e.possibleDepuis && t - e.possibleDepuis > 45 * S && e.lancements === 0 && !e.juge) {
                e.juge = true;
                contredit('un horaire part, même en retard', `${e.horaire.time} ${e.horaire.ambiance ?? 'robot'}`);
            }
        }
    }

    function surveillerMinuteries() {
        for (const m of minuteries) {
            if (!m.vivante) continue;
            if (t > m.at + RETARD + MIN) { m.vivante = false; continue; }
            const ses = m.cles.map((cle) => lampe(cle).card);
            const allumees = m.cles.filter((cle) => vraie(cle).isActive);
            if (allumees.length === 0) {
                // Vue éteinte par l'API, elle s'en va ; rallumée avant, ou pendant une panne, on ne peut pas savoir.
                if (calme(t - 7 * S, 'api', ...ses) && m.cles.every((cle) => t - suivi[cle].change > 7 * S)) m.vivante = false;
                m.flou = true;
                continue;
            }
            if (m.flou || t < m.at + 17 * S || !calme(t - 17 * S, 'api', ...ses)) continue;
            for (const cle of allumees) if (suivi[cle].change < m.at) contredit('une minuterie éteint à l’heure', cle);
        }
    }

    function surveillerMinuteriesPrises() {
        for (const m of minuteriesPrises) {
            // Sans l'API non plus, elle ne tourne pas au-delà : la carte connaît l'heure depuis qu'elle a allumé la prise.
            // Rallumée depuis, l'API arrêtée : c'est quelqu'un.
            if (m.lance && !m.flou && !m.finieA && vraiePrise(m.cle).isActive && suiviPrises[m.cle].change < m.at && t > m.at + 10 * S + 2 * SUITE && t < m.at + H) contredit('une prise allumée pour un temps s’arrête à l’heure, même sans l’API', m.cle);
            if (!m.vivante) continue;
            if (t > m.at + RETARD + MIN) { m.vivante = false; continue; }
            // L'ordre d'allumer est peut-être encore en route.
            if (m.lance && t - m.debut <= SUITE && !vraiePrise(m.cle).isActive) continue;
            const [vu, sa] = [suiviPrises[m.cle], lampe(m.cle).card];
            if (!vraiePrise(m.cle).isActive) {
                // Vue à l'arrêt par l'API, elle s'en va ; relancée avant, on ne peut pas savoir.
                if (calme(t - 7 * S, 'api', sa) && t - vu.change > 7 * S) m.vivante = false;
                m.flou = true;
                continue;
            }
            // Rien n'excuse un ordre perdu : revenue, la carte doit encore l'arrêter, tant que le retard est permis.
            if (m.flou || vu.change >= m.debut + (m.lance ? SUITE : 0) || t < m.at + 17 * S || t > m.at + RETARD - SUITE || !calme(t - 17 * S, 'api', sa)) continue;
            contredit('une minuterie éteint à l’heure', m.cle);
        }
    }

    // ---- L'API : chaque démarrage repart de modules neufs, il ne lui reste que la base.
    async function demarrer() {
        for (const fichier of Object.keys(require.cache)) if (fichier.startsWith(SRC)) delete require.cache[fichier];
        for (const nom of mongoose.modelNames()) mongoose.deleteModel(nom);
        const neuve = Object.fromEntries(MODELES.map((nom) => [nom[0].toUpperCase() + nom.slice(1), require(`${SRC}models/${nom}.model`)]));
        Object.assign(neuve, { Clock: require(`${SRC}helpers/clock`), Soleil: require(`${SRC}helpers/soleil`), Cartes: require(`${SRC}controllers/card.controller`), Horloge: require(`${SRC}horloge`) });
        const { note } = neuve.Journal;
        neuve.Journal.note = (evenement) => { ligne(evenement); note(evenement); };
        if (robot) neuve.Robot.use(robot);
        neuve.Porte.use(serrure);
        await neuve.Horloge.load();
        for (const su of Object.values(entendu)) su.relu = true;
        for (const vu of Object.values(suivi)) vu.su = null;
        for (const m of [...Object.values(muets), ...appareils]) m.relances++;
        // Le compte d'une minute n'est pas en base : il repart.
        for (const a of airs) {
            a.haut.tard = a.bas.tard = null;
            if (!a.silenceNote) a.reprise = t;
        }
        apiDepuis = alerteLue = t;
        api = neuve;
    }
    // Attend tout ce qui s'écrit.
    async function poser() {
        await Promise.all([api.Regle.flush(), api.Air.flush(), api.Reveil.flush(), minuteries.length + minuteriesPrises.length > 0 && api.Minuterie.flush(), api.Alerte.flush(), api.Carte.flush(), api.Appareil.flush(), api.Oubli.flush(), api.Passage.flush(), api.Marche.flush(), api.Fenetre.flush(), api.Absence.flush()]);
        await new Promise((resolve) => setImmediate(resolve));
    }
    async function arreter() {
        // Dépassé depuis moins d'une minute : l'API a pu l'oublier.
        for (const e of exces) if (e.tard !== null && t - e.tard < MIN + MARGE) e.tard = null;
        for (const c of chutes) if (!c.dit && c.tard !== null && t - c.tard < MIN + MARGE) c.tard = null;
        // Un silence de plus d'une minute est en base, un plus court repart de zéro.
        for (const a of airs) a.silenceNote = t - Math.max(a.connu, a.reprise) > MIN + MARGE;
        await poser();
        await new Promise((resolve) => setTimeout(resolve, 10));
        await Promise.all([api.Journal.flush(), api.Capteur.flush(), api.Marche.flush(), api.Fenetre.flush()]);
        api = null;
    }

    class Carte extends SimulatedCard {
        prochain = 0;
        async exchange(message) {
            if (!api || enPanne(this.id)) throw new Error('injoignable');
            let reponse;
            api.Cartes.sync({ body: message }, { send: (corps) => { reponse = corps; } });
            ecouter(this.id);
            ecouterClimat(message);
            ecouterAir(message);
            ecouterPassages(this.id);
            for (const { id, isActive } of message.lamps) {
                const vu = suivi[`${this.id}/${id}`];
                vu.su = { isActive };
                vu.estRendue ||= !isActive;
            }
            return reponse;
        }
    }
    for (const id of Object.keys(LAMPES)) {
        const sensors = CAPTEURS[id].map((piece) => ({ id: piece, room: piece, read: () => ({ presence: present(piece), temperature: mesurer(piece, 'temperature'), humidity: mesurer(piece, 'humidity') }) }));
        cartes[id] = new Carte({ id, lamps: LAMPES[id], sensors, plugs: PRISES[id] });
    }

    function panne(qui, duree, rendre) {
        if (enPanne(qui)) return false;
        const p = { qui, debut: t, fin: Infinity };
        pannes.push(p);
        prevoir(t + duree, async () => {
            await rendre?.();
            // L'API et une carte se retrouvent au plus tard au prochain essai de la carte, 5 s après.
            p.fin = t + 6 * S;
            verifs.push({ at: p.fin, faire: () => {} });
        });
        return true;
    }
    // fin passe au futur dès le retour : enPanne ne vaut que pendant la panne.
    async function redemarrer(duree) {
        if (!api || enPanne('api')) return;
        compter('redémarrage');
        dire(`l’API s’arrête ${Math.round(duree / S)} s`);
        await arreter();
        panne('api', duree, async () => {
            await demarrer();
            dire('l’API revient');
        });
    }
    // Sans réseau, la lampe reste comme elle est et l'interrupteur marche. Sans courant, elle revient éteinte, réglages d'usine.
    function debrancher(id, duree, sansCourant) {
        if (!panne(id, duree, () => { dire(`la carte ${id} revient`); })) return;
        compter(sansCourant ? 'coupure de courant' : 'carte débranchée');
        dire(`la carte ${id} ${sansCourant ? 'n’a plus de courant' : 'perd le réseau'} ${Math.round(duree / S)} s`);
        if (!sansCourant) return;
        for (const { id: l, ...neuve } of LAMPES[id]) {
            const cle = `${id}/${l}`;
            gener(cle);
            Object.assign(vraie(cle), neuve);
            Object.assign(suivi[cle], { gout: { brightness: neuve.brightness, color: neuve.color }, coupure: t, change: t, par: new Set(), dues: [], aCouper: 0 });
        }
        cartes[id].stops.clear();
        for (const { id: p } of PRISES[id]) {
            vraiePrise(`${id}/${p}`).isActive = false;
            Object.assign(suiviPrises[`${id}/${p}`], { coupure: t, change: t, par: new Set() });
        }
    }

    // ---- Les gestes de l'habitant. L'API répond comme à l'appli : un refus ne casse rien.
    async function demander(geste) {
        if (!api) return undefined;
        try {
            return await geste();
        } catch (err) {
            if (!err.status) throw err;
            return undefined;
        }
    }
    function appuyer(cle) {
        const { card: sa, id } = lampe(cle);
        // Sans courant, l'interrupteur ne fait rien.
        if (enPanne(sa) && suivi[cle].coupure >= pannes.findLast(({ qui }) => qui === sa).debut) return;
        cartes[sa].press(id);
        compter('interrupteur');
        const isActive = vraie(cle).isActive;
        dire(`interrupteur : ${cle} ${isActive ? 'allumée' : 'éteinte'}`);
        Object.assign(suivi[cle], { par: new Set(isActive ? ['main'] : []), change: t, geste: t, dues: [], aCouper: 0 });
        gener(cle);
    }
    // Le bouton de la prise, ou l'appli.
    function appuyerPrise(cle) {
        const { card: sa, id } = lampe(cle);
        const vu = suiviPrises[cle];
        if (enPanne(sa) && vu.coupure >= pannes.findLast(({ qui }) => qui === sa).debut) return;
        // L'ordre d'une règle est en route : pour la maison, c'est elle.
        const estSue = calme(t - SUITE, 'api', sa) && !(t - vu.diteAllumeeA <= SUITE);
        cartes[sa].press(id);
        const { isActive } = vraiePrise(cle);
        compter('bouton de prise');
        dire(`bouton : ${cle} ${isActive ? 'allumée' : 'éteinte'}`);
        if (!isActive) refuser(cle);
        // Rallumée sans que l'API l'ait vue éteinte, elle est encore à la règle pour elle.
        Object.assign(vu, { par: new Set(isActive ? ['main', ...(estSue ? [] : ['règle'])] : []), change: t, geste: t, ...(isActive && { refus: false }) });
    }
    const commanderPrise = (cle, isActive) => demander(() => {
        const { card: sa, id } = lampe(cle);
        const vu = suiviPrises[cle];
        // Même refusé, carte muette : l'ambiance qui devait l'éteindre à son retour la laisse.
        if (isActive) vu.voulueA = t;
        api.Prise.order(sa, id, { isActive });
        compter('prise à l’appli');
        dire(`appli : ${cle} ${isActive}`);
        Object.assign(vu, { ordre: { at: t, isActive }, geste: t });
        if (!isActive) vu.peutEtreRefus = true;
        // Redemandée, même si l'ordre se perd : la règle peut la relancer.
        else vu.refus = false;
    });
    // Une règle arrêtée, reprise, ou son seuil changé.
    const changerAir = (i, changes) => demander(async () => {
        const a = airs[i];
        // Retirée par un fichier.
        if (!a.id) return;
        const { sensor, plug, measure, above, isEnabled } = { ...a, ...changes };
        await api.Air.replace(a.id, { sensor, plug, measure, above, isEnabled });
        compter('règle de prise changée');
        dire(`règle de prise ${i} : ${JSON.stringify(changes)}`);
        airChange(a, { above, isEnabled });
    });
    function airChange(a, { above, isEnabled }) {
        const { measure } = a;
        const etaitActive = a.isEnabled;
        Object.assign(a, { above, isEnabled });
        // Le seuil encore dépassé, rien ne change ; sinon elle repart de zéro. Capteur muet : on ne sait pas.
        if (t - a.connu > 4 * S) return void Object.assign(a, { sur: false, haut: { tot: a.haut.tot, tard: null }, bas: { tot: a.bas.tot, tard: null } });
        const estHaut = etaitActive && a.valeur > above;
        const compte = (estVrai) => ({ tot: estVrai ? t : null, tard: estVrai ? t : null });
        if (!estHaut) Object.assign(a, { sur: false, peut: false, plusDepuis: t });
        Object.assign(a, { haut: { ...compte(a.valeur > above), ...(estHaut && a.haut.tot && { tot: a.haut.tot }) }, bas: compte(a.valeur <= above - RECUL[measure]) });
    }
    function vouloir(cle) {
        if (!api.Lumos.isCardOnline(lampe(cle).card) && vraie(cle).isActive) suivi[cle].par.add('main');
    }
    const commander = (cle, reglages) => demander(async () => {
        const { card: sa, id } = lampe(cle);
        const possibles = Object.fromEntries(Object.entries(reglages).filter(([nom]) => nom in vraie(cle)));
        // Refusé, carte muette : il la voulait allumée, elle est à lui.
        if (possibles.isActive !== false) vouloir(cle);
        api.Lumos.order(sa, id, possibles);
        compter('appli');
        dire(`appli : ${cle} ${JSON.stringify(possibles)}`);
        gener(cle);
        Object.assign(suivi[cle], { ordre: { at: t, ...possibles }, geste: t });
        // Déjà allumée, elle devient à lui.
        if (possibles.brightness) choisir(cle, possibles);
    });
    const lancer = (nom) => demander(async () => {
        const id = AMBIANCES[nom] && idDe[nom];
        if (!id) return;
        dire(`appli : ambiance ${nom}`);
        for (const l of AMBIANCES[nom].lamps) {
            const cle = `${l.card}/${l.id}`;
            if (l.isActive) vouloir(cle);
            if (!api.Lumos.isCardOnline(l.card)) continue;
            gener(cle);
            Object.assign(suivi[cle], { ordre: { at: t, isActive: l.isActive }, geste: t });
            choisir(cle, l);
        }
        for (const p of AMBIANCES[nom].plugsOff ?? []) if (api.Lumos.isCardOnline(p.card)) arreterPrise(nomDe(p));
        await api.Ambiance.launch(id, { how: 'Au doigt' });
        compter('ambiance');
    });
    const compterAvant = (cible, minutes) => demander(async () => {
        const { id } = await api.Minuterie.create({ ...cible, minutes });
        compter('minuterie');
        const lesCles = cible.lamp ? [`${cible.lamp.card}/${cible.lamp.id}`] : cles.filter((cle) => vraie(cle).room === cible.room);
        dire(`minuterie : ${lesCles.join(', ')} dans ${minutes} min`);
        for (const m of minuteries) if (m.nom === JSON.stringify(cible)) m.vivante = false;
        const m = { id, nom: JSON.stringify(cible), cles: lesCles, qui: cibleDe({ lamp: null, room: null, ...cible }), minutes, debut: t, at: t + minutes * MIN, vivante: true };
        minuteries.push(m);
        prevoir(m.at, () => {});
        if (de.chance(0.2)) {
            prevoir(t + de.entre(0.2, 0.9) * minutes * MIN, () => demander(async () => {
                if (!m.vivante) return;
                m.vivante = false;
                api.Minuterie.remove(id);
                dire('minuterie annulée');
            }));
        }
    });
    const finir = (m) => { if (m.vivante) Object.assign(m, { vivante: false, finieA: t }); };
    // lance : l'allumer du même geste.
    const arreterDans = (cle, minutes, lance = false) => demander(async () => {
        const vu = suiviPrises[cle];
        if (lance) vu.voulueA = t;
        const { id } = await api.Minuterie.create({ plug: lampe(cle), minutes, ...(lance && { turnsOn: true }) });
        compter(lance ? 'prise allumée pour un temps' : 'minuterie de prise');
        dire(`minuterie : la prise ${cle} ${lance ? 'pendant' : 'dans'} ${minutes} min`);
        for (const m of minuteriesPrises) if (m.cle === cle) finir(m);
        if (lance) Object.assign(vu, { ordre: { at: t, isActive: true }, geste: t, refus: false });
        const m = { id, cle, minutes, debut: t, at: t + minutes * MIN, vivante: true, flou: false, lance };
        minuteriesPrises.push(m);
        prevoir(m.at, () => {});
        return m;
    });
    const suspendre = (id, minutes) => demander(async () => {
        await api.Regle.setPause({ room: id, minutes }, { how: 'Au doigt' });
        compter(minutes === null ? 'pause annulée' : 'pause');
        dire(minutes === null ? `règles reprises : ${id}` : `règles en pause : ${id}, ${minutes} min`);
        if (minutes !== null && !enPause(id)) pauses[id].debut = t;
        // Reprises sans être en pause : rien n'a changé.
        pauses[id].jusqua = minutes === null ? Math.min(pauses[id].jusqua, t) : t + minutes * MIN;
        prevoir(pauses[id].jusqua, () => {});
    });
    // « Pas de Bonne nuit ce soir », depuis la page : ce lancement n'est plus attendu, et serait une contradiction ; ou il l'est de nouveau.
    const sauter = (e, isSkipped) => demander(async () => {
        // Changé ou retiré depuis par un fichier.
        if (isSkipped ? !echeances.includes(e) : !sautes.has(e)) return;
        await api.Horaire.setSkipped(e.horaire.id, { day: e.jour, isSkipped }, { how: 'Au doigt' });
        compter(isSkipped ? 'horaire sauté' : 'horaire rétabli');
        dire(`appli : horaire ${isSkipped ? 'sauté' : 'rétabli'}, ${e.jour} ${e.horaire.time}`);
        const i = echeances.indexOf(e);
        if (i >= 0) echeances.splice(i, 1);
        if (!isSkipped) echeances.push(e);
        sautes[isSkipped ? 'add' : 'delete'](e);
        (sautesDe[e.horaire.id] ??= new Set())[isSkipped ? 'add' : 'delete'](e.jour);
    });
    // « Réveille-moi demain à… », « pas de réveil demain » : ce qui était prévu ce jour-là ne l'est plus. time null : aucun réveil.
    const dicterReveil = (jour, cle, time) => {
        // Maison en panne : il redemande une minute plus tard, tant que ce n'est pas déjà le jour dit.
        if (!api) return void (t + MIN < Clock.dateOf(`${jour} 00:00`) && prevoir(t + MIN, () => dicterReveil(jour, cle, time)));
        return demander(() => regler(jour, cle, time));
    };
    const regler = async (jour, cle, time) => {
        const by = { how: 'À la voix' };
        if (time) await api.Reveil.setOnce({ lamp: lampe(cle), moment: `${jour} ${time}` }, by);
        else api.Reveil.skipDay(jour, by);
        compter(time ? 'réveil dicté' : 'réveil coupé');
        dire(time ? `à la voix : réveil ${cle} ${jour} ${time}` : `à la voix : pas de réveil ${jour}`);
        for (let i = echeances.length - 1; i >= 0; i--) {
            const { reveil, at } = echeances[i];
            if (reveil && api.Clock.momentOf(at).startsWith(jour) && (!time || `${reveil.lamp.card}/${reveil.lamp.id}` === cle)) {
                echeances.splice(i, 1);
                if (reveil.id) joursCoupes.add(`${reveil.id} ${jour}`);
            }
        }
        const at = time && api.Clock.dateOf(`${jour} ${time}`);
        if (!time || at > fin - 15 * MIN) return;
        const { brightness, minutes } = api.Reveil.findAll().find((reveil) => reveil.date === jour && reveil.time === time);
        const e = { reveil: { lamp: lampe(cle), time, brightness, minutes }, at, debut: at - minutes * MIN, lancements: 0 };
        echeances.push(e);
        for (const quand of [e.debut, e.at]) prevoir(quand, () => {});
    };
    // ---- Un fichier de réglages remis. L'arbitre suit chaque changement un par un, à l'instant où la maison le fait : elle vit pendant ce temps.
    const idDe = {};
    // « id AAAA-MM-JJ » : les jours où un réveil de la semaine ne sonne pas, coupé ou remplacé à la voix.
    const joursCoupes = new Set();
    let premier;
    let aRemettre = null;
    const prevoirTout = (e) => { for (const at of [e.debut, e.at]) if (at > t) prevoir(at, () => {}); };
    const retirer = (liste, id) => { const i = liste.findIndex((un) => un.id === id); return i < 0 ? null : liste.splice(i, 1)[0]; };

    function changerRegle(id, neuve) {
        const ancienne = retirer(REGLES, id);
        if (neuve) REGLES.push({ ...neuve, id });
        for (const cle of cles) {
            const vu = suivi[cle];
            if (!(ancienne && nomme(cle)(ancienne)) && !(neuve && nomme(cle)(neuve))) continue;
            vu.regleA = t;
            if (!ancienne?.isEnabled && ancienne?.isEnabled !== undefined) continue;
            if (!ancienne || !nomme(cle)(ancienne) || !vraie(cle).isActive || !(vu.par.has('règle') || vu.par.has('absence'))) continue;
            vu.dues = [...vu.dues.filter((due) => due.id !== id), ancienne];
            if (reglesDe(cle).length === 0) compter('règle retirée, lampe allumée');
        }
    }
    function changerPrise(id, neuve) {
        let a = airs.find((un) => un.id === id);
        if (!a) {
            a = airs.find((un) => !un.id && nomDe(un.sensor) === nomDe(neuve.sensor) && nomDe(un.plug) === nomDe(neuve.plug) && un.measure === neuve.measure);
            // Neuve : elle recompte sa minute.
            Object.assign(a, { id, haut: { tot: null, tard: null }, bas: { tot: null, tard: null }, isEnabled: false });
        } else if (!neuve) {
            a.id = null;
            if (vraiePrise(nomDe(a.plug)).isActive && a.isEnabled && a.sur) compter('règle retirée, prise allumée');
        }
        airChange(a, neuve ?? { above: a.above, isEnabled: false });
    }
    function changerAmbiance(id, neuve) {
        const nom = neuve?.name ?? Object.keys(idDe).find((un) => idDe[un] === id);
        if (neuve) { idDe[nom] = id; AMBIANCES[nom] = structuredClone(neuve); }
        else { delete idDe[nom]; delete AMBIANCES[nom]; }
    }
    // Ce que l'horloge lui promet à partir d'ici, sans ce qui a déjà eu lieu.
    const resteAVivre = (at) => at <= fin - 15 * MIN;
    // Les jours sautés de chaque horaire, même un jour qu'un fichier vient de lui retirer : rendu par un autre, il est encore sauté.
    const sautesDe = {};
    function changerHoraire(id, neuf) {
        const ancien = retirer(HORAIRES, id);
        const horaire = neuf && { ...neuf, id, ambiance: neuf.ambiance && Object.keys(idDe).find((nom) => idDe[nom] === neuf.ambiance) };
        if (horaire) HORAIRES.push(horaire);
        const miens = [...echeances, ...sautes].filter((e) => e.horaire?.id === id);
        const lances = miens.filter((e) => e.lancements > 0);
        // À la même heure, en retard ou à l'instant : il part encore.
        const enAttente = miens.filter((e) => e.lancements === 0 && !sautes.has(e) && e.at <= t && t <= e.at + RETARD && !(e.at <= absence.finie)
            && horaire?.isEnabled && horaire.time === ancien.time && horaire.days.includes(Clock.weekday(e.jour)));
        const joursSautes = sautesDe[id] ?? new Set();
        for (const e of miens) {
            if (lances.includes(e)) { if (!horaire?.isEnabled) e.estAbandonne = true; continue; }
            if (enAttente.includes(e)) { e.horaire = horaire; compter('horaire en retard gardé'); continue; }
            sautes.delete(e);
            if (echeances.includes(e)) echeances.splice(echeances.indexOf(e), 1);
        }
        if (!horaire?.isEnabled) return;
        const ici = Clock.momentOf(t);
        for (let n = -1; n <= jours; n++) {
            const jour = jourA(n);
            const moment = horaire.days.includes(Clock.weekday(jour)) && api.Soleil.momentOn(jour, horaire.time);
            if (!moment || moment <= ici || lances.some((e) => Clock.momentOf(e.at) >= moment)) continue;
            // À l'heure d'hiver, l'horloge a pu passer cette heure et y revenir.
            const at = premier(moment) > t ? premier(moment) : premier(moment) + H;
            if (!resteAVivre(at)) continue;
            const e = { horaire, jour, at, lancements: 0 };
            if (joursSautes.has(jour)) sautes.add(e);
            else echeances.push(e);
            prevoirTout(e);
        }
    }
    // Par réveil, les heures où il a pu être empêché (lampe déjà allumée, absence) : déplacé à une heure déjà passée, il n'a plus d'échéance pour le dire, mais
    // la maison le sait encore, et remis à son heure par un autre fichier il ne recommence pas.
    const empeches = {};
    function changerReveil(id, neuf) {
        const ancien = retirer(REVEILS, id);
        const reveil = neuf && { ...neuf, id };
        if (reveil) REVEILS.push(reveil);
        const vaut = (at) => reveil?.isEnabled && reveil.time === ancien.time && reveil.days.includes(Clock.weekday(Clock.momentOf(at).slice(0, 10)));
        // Déjà commencés, arrêtés ou empêchés, ce jour-là : ils ne recommencent pas.
        const regles = (empeches[id] ?? []).map((at) => ({ at, estSur: false }));
        for (const e of echeances.filter((x) => x.reveil?.id === id)) {
            const cle = nomDe(e.reveil.lamp);
            // Déjà retiré par un autre fichier : remis, il sonne.
            if (e.estRetire) { if (e.estFlou) regles.push({ at: e.at, estSur: false }); continue; }
            if (e.lancements > 0 || e.finiA) {
                const monte = !e.finiA && t < e.at + SUITE && !e.juge;
                if (monte && !vaut(e.at)) {
                    compter(neuf ? 'réveil déplacé pendant la montée' : 'réveil retiré pendant la montée');
                    if (e.gene) regles.push({ at: e.at, estSur: false });
                    else Object.assign(suivi[cle], { aCouper: t, coupeA: t });
                    e.finiA = t;
                    e.gene ??= t;
                    e.estRetire = true;
                    e.estFlou = regles.some(({ at }) => at === e.at);
                    continue;
                }
                if (monte) { e.reveil = reveil; compter('réveil changé pendant la montée'); }
                regles.push({ at: e.at, estSur: !e.gene || Boolean(e.finiA) });
                continue;
            }
            // Sa carte se tait depuis l'heure dite : il peut encore commencer.
            if (e.at <= t && t <= e.at + RETARD + 2 * MIN && vaut(e.at)) { e.reveil = reveil; continue; }
            if (e.debut <= t && e.gene) {
                compter('réveil empêché, puis changé');
                regles.push({ at: e.at, estSur: false });
                (empeches[id] ??= []).push(e.at);
            }
            echeances.splice(echeances.indexOf(e), 1);
        }
        if (!reveil?.isEnabled) return;
        for (let n = -1; n <= jours + 1; n++) {
            const jour = jourA(n);
            const moment = `${jour} ${reveil.time}`;
            const at = Clock.dateOf(moment);
            if (!reveil.days.includes(Clock.weekday(jour)) || moment <= Clock.momentOf(t) || !resteAVivre(at) || joursCoupes.has(`${id} ${jour}`)) continue;
            if (regles.some((fini) => fini.estSur && fini.at >= at)) continue;
            const e = { reveil, at, debut: at - reveil.minutes * MIN, lancements: 0 };
            // Peut-être déjà empêché ce matin : partir ou non va.
            if (regles.some((fini) => fini.at >= at)) e.gene = t;
            // Remis pendant le temps de sa montée : il commence aussitôt.
            if (e.debut <= t) e.remisA = t;
            echeances.push(e);
            prevoirTout(e);
        }
    }
    const SUIVRE = { Regle: changerRegle, Air: changerPrise, Ambiance: changerAmbiance, Horaire: changerHoraire, Reveil: changerReveil };

    // Une pièce qu'on n'écoute plus : ce qui s'y passait ne se dira pas.
    function ignorer(liste) {
        ignores = new Set(liste.map(({ id }) => id));
        for (const id of ignores) Object.assign(passages[id], { visite: null, aDire: passages[id].aDire.filter(({ fin }) => fin) });
    }

    // Un fichier d'un autre jour : celui du début, avec des choses en moins et d'autres réglées autrement.
    function autreFichier(tirer) {
        const f = structuredClone(fichierDeBase);
        const garder = (liste, p) => liste.filter(() => !tirer.chance(p));
        f.regles = garder(f.regles, 0.3).map((r) => (tirer.chance(0.4) ? { ...r, offAfterMinutes: Math.ceil(tirer.entre(0, 12)) } : tirer.chance(0.1) ? { ...r, isEnabled: false } : r));
        f.air = garder(f.air, 0.25).map((r) => (tirer.chance(0.3) ? { ...r, above: r.above + tirer.parmi([-1, 1, 3]) } : tirer.chance(0.1) ? { ...r, isEnabled: false } : r));
        const ote = tirer.chance(0.3) ? tirer.parmi(['Ronde', 'Soirée', 'Bonne nuit']) : null;
        f.ambiances = f.ambiances.filter(({ name }) => name !== ote).map((une) => (une.name === 'Soirée' && tirer.chance(0.4) ? { ...une, lamps: une.lamps.map((l) => (l.isActive ? { ...l, brightness: 45 } : l)) } : une));
        const heures = { 'Bonne nuit': ['22:20', '23:05', '23:50'], Soirée: ['sunset+30', '19:10'], null: ['10:40', '15:05'] };
        f.horaires = garder(f.horaires.filter(({ ambiance }) => ambiance !== ote || ote === null), 0.15).map((h) => ({
            ...h, ...(heures[h.ambiance] && tirer.chance(0.4) && { time: tirer.parmi(heures[h.ambiance]) }), ...(tirer.chance(0.2) && { days: garder(TOUS, 0.3).concat(7).filter((x, i, l) => l.indexOf(x) === i) }),
            ...(tirer.chance(0.1) && { isEnabled: false }),
        }));
        f.reveils = garder(f.reveils, 0.25).map((r) => ({
            ...r, ...(tirer.chance(0.4) && { time: r.time === '00:10' ? '00:05' : tirer.parmi(['06', '07', '08']) + r.time.slice(2, 4) + (r.days.includes(1) ? '5' : '3') }),
            ...(tirer.chance(0.3) && { brightness: tirer.parmi([60, 77, 90]) }), ...(tirer.chance(0.2) && { minutes: tirer.parmi([5, 20, 60]) }),
        }));
        // Un tirage à part.
        f.passages = { ignored: Object.entries(CARTE_DE).filter(() => passants.chance(0.3)).map(([id, card]) => ({ card, id })).sort((x, y) => (nomDe(x) < nomDe(y) ? -1 : 1)) };
        f.porte = { lockAfterMinutes: tirer.parmi([null, 2, 15]) };
        return f;
    }
    // vivreUnPas : les échanges et les horloges de cette seconde, au milieu des changements ; apres : après combien d'entre eux.
    async function remettre({ fichier, apres }, vivreUnPas) {
        dire(`réglages remis : ${fichier === fichierDeBase ? 'ceux du début' : 'd’autres'}`);
        compter('réglages remis');
        if (enPanne('bas') || enPanne('haut')) compter('réglages remis, carte muette');
        if (absence.active) compter('réglages remis pendant l’absence');
        let faits = 0;
        let estVecu = false;
        const vivreIci = async () => { estVecu = true; await vivreUnPas(); };
        if (apres === 0) await vivreIci();
        const vrais = [];
        for (const [nom, suivre] of Object.entries(SUIVRE)) {
            for (const geste of ['create', 'replace', 'remove']) {
                const vrai = api[nom][geste];
                vrais.push(() => { api[nom][geste] = vrai; });
                api[nom][geste] = async (...args) => {
                    const rendu = await vrai(...args);
                    const id = geste === 'create' ? rendu.id : args[0];
                    const neuf = geste === 'remove' ? null : rendu;
                    dire(`  ${nom} ${geste} ${neuf ? JSON.stringify({ ...neuf, id: undefined, last: undefined, skipped: undefined }) : ''}`);
                    suivre(id, neuf);
                    if (++faits === apres) { compter('la maison vit au milieu d’une remise'); await vivreIci(); }
                    return rendu;
                };
            }
        }
        const remplacer = api.Passage.replace;
        vrais.push(() => { api.Passage.replace = remplacer; });
        api.Passage.replace = async (reglages) => {
            const rendu = await remplacer(reglages);
            ignorer(rendu.ignored);
            return rendu;
        };
        try {
            await api.Reglages.restore(structuredClone(fichier), { how: 'Au doigt' });
        } finally {
            for (const rendre of vrais) rendre();
        }
        const trier = ({ savedAt, seuils, ...reste }) => JSON.stringify(Object.entries(reste).map(([nom, partie]) => [nom, Array.isArray(partie) ? partie.map((un) => JSON.stringify(un)).sort() : partie]));
        if (trier(await api.Reglages.save()) !== trier(fichier)) contredit('les réglages remis sont ceux du fichier', '');
        if (!estVecu) await vivreIci();
    }

    async function absenter(isActive) {
        if (!api) return prevoir(t + MIN, () => absenter(isActive));
        if (absence.active === isActive) return undefined;
        dire(isActive ? 'départ' : 'retour');
        compter(isActive ? 'départ' : 'retour');
        // Celle d'un visiteur, si le sort est tombé dessus pendant la soirée, est devenue celle de la présence simulée.
        if (!isActive && enSoiree()) for (const cle of cles) if (vraie(cle).isActive) suivi[cle].par.add('absence');
        for (const cle of cles) {
            suivi[cle].aRendre = !isActive && vraie(cle).isActive && suivi[cle].par.has('absence');
            suivi[cle].estRendue = false;
            if (suivi[cle].aRendre) compter(enPanne(lampe(cle).card) ? 'lampe simulée au retour, carte muette' : 'lampe simulée au retour');
        }
        finirPassages();
        if (isActive) prevoirPassants();
        Object.assign(absence, isActive ? { active: true, depuis: t, robots: 0 } : { active: false, finie: t });
        await demander(() => api.Absence.set({ isActive, simulates: true, cleans: true }));
        return undefined;
    }
    // Pendant l'absence qui commence : un cambrioleur, un animal, quelqu'un qui arrose, dès les premières minutes ou des heures après ; il change de pièce, revient, et
    // l'API ou la carte s'arrête parfois à ce moment.
    function prevoirPassants() {
        if (!avecPassants) return;
        const depuis = t;
        const siAbsent = (at, faire) => prevoir(at, () => { if (absence.active && absence.depuis === depuis) return faire(); });
        // La première absence, à coup sûr : l'API s'arrête juste après un passage, pas encore au journal, puis quelqu'un revient dans la même pièce bien plus tard.
        const ecoutees = Object.keys(CARTE_DE).filter((id) => !ignores.has(id));
        const pieceDite = vecu.départ === 1 && ecoutees.length > 0 ? passants.parmi(ecoutees) : null;
        for (const [k, debut] of [passants.entre(0.5, 9), passants.entre(6, 50), passants.entre(40, 300), passants.entre(300, 2000)].entries()) {
            const pieceSure = k === 1 ? pieceDite : null;
            let at = depuis + (pieceSure ? Math.max(debut, 15) : debut) * MIN;
            for (let i = 0; i < 2; i++) {
                const [auHasard, duree] = [passants.parmi(Object.keys(CARTE_DE)), passants.parmi([passants.entre(2, 50) * S, passants.entre(1, 20) * MIN, passants.entre(20, 70) * MIN])];
                const piece = pieceSure ?? auHasard;
                siAbsent(at, () => { passant.piece = piece; dire(`passant : ${piece}`); });
                prevoir(at + duree, () => { if (passant.piece === piece) { passant.piece = null; dire('passant : parti'); } });
                const [malheur, milieu, longueur] = [passants.nombre(), at + passants.entre(0, 1.2) * duree, passants.parmi([passants.entre(2, 60) * S, passants.entre(1, 12) * MIN])];
                if (pieceSure && i === 0) siAbsent(at + 2 * MIN, () => redemarrer(20 * S));
                else if (malheur < 0.25) siAbsent(milieu, () => redemarrer(longueur));
                else if (malheur < 0.45) siAbsent(milieu, () => debrancher(CARTE_DE[piece], longueur, false));
                if (passants.chance(0.5)) siAbsent(at + passants.parmi([passants.entre(0.05, 0.5), passants.entre(0.5, 40)]) * MIN, () => demander(() => {
                    api.Passage.dismiss(CARTE_DE[piece], piece);
                    passages[piece].visite.vue = true;
                    compter('passage vu');
                    dire(`appli : passage vu, ${piece}`);
                }));
                at += duree + (pieceSure ? 40 : passants.parmi([passants.entre(0.1, 5), passants.entre(20, 45)])) * MIN;
            }
        }
    }
    const aller = (piece) => { habitant.piece = piece; dire(`habitant : ${piece ?? 'sorti'}`); };

    // ---- La semaine
    const Clock = require(`${SRC}helpers/clock`);
    const jourA = (n) => Clock.shiftDay(lundi, n);
    const a = (n, heures) => Clock.dateOf(`${jourA(n)} 00:00`) + heures * H;
    t = a(-1, 20);
    const fin = a(jours, 0.5);
    mock.timers.setTime(t);
    robot = null;
    await demarrer();
    const { SimulatedRobot } = require(`${SRC}robots/simule`);
    robot = new SimulatedRobot();
    api.Robot.use(robot);
    await Promise.all([api.Absence, api.Air, api.Alerte, api.Appareil, api.Capteur, api.Carte, api.Fenetre, api.Horaire, api.Journal, api.Lumos, api.Marche, api.Minuterie, api.Oubli, api.Passage, api.Pause, api.Porte, api.Prise, api.Regle, api.Reveil, api.Ambiance].map((m) => m.clear()));
    api.Porte.use(serrure);
    await api.Oubli.replace({ hours: PRISE_OUBLIEE });
    // Un animal vit dans l'une des pièces.
    const animal = passants.parmi(Object.keys(CARTE_DE));
    ignorer((await api.Passage.replace({ ignored: [{ card: CARTE_DE[animal], id: animal }] })).ignored);
    for (const regle of REGLES) regle.id = (await api.Regle.create(regle)).id;
    for (const a of airs) a.id = (await api.Air.create(a)).id;
    for (const [name, reste] of Object.entries(AMBIANCES)) idDe[name] = (await api.Ambiance.create({ name, ...reste })).id;
    for (const horaire of HORAIRES) horaire.id = (await api.Horaire.create({ ...horaire, ambiance: idDe[horaire.ambiance] ?? null })).id;
    for (const reveil of REVEILS) reveil.id = (await api.Reveil.create(reveil)).id;
    const fichierDeBase = await api.Reglages.save();

    // Le premier instant où l'horloge de la maison a atteint ce moment, changements d'heure compris.
    premier = (moment) => {
        let at = Clock.dateOf(moment) - 2 * H;
        while (Clock.momentOf(at) < moment) at += MIN;
        return at;
    };
    for (let n = -1; n <= jours; n++) {
        const jour = jourA(n);
        for (const horaire of HORAIRES) {
            if (horaire.days.includes(Clock.weekday(jour))) echeances.push({ horaire, jour, at: premier(api.Soleil.momentOn(jour, horaire.time)), lancements: 0 });
        }
        for (const reveil of REVEILS) {
            if (!reveil.days.includes(Clock.weekday(jour))) continue;
            const at = Clock.dateOf(`${jour} ${reveil.time}`);
            echeances.push({ reveil, at, debut: at - reveil.minutes * MIN, lancements: 0 });
        }
    }
    for (let i = echeances.length - 1; i >= 0; i--) if ((echeances[i].debut ?? echeances[i].at) <= t || echeances[i].at > fin - 15 * MIN) echeances.splice(i, 1);
    for (const e of echeances) for (const at of [e.debut, e.at]) if (at) prevoir(at, () => {});

    // Un voyage, de quelques heures à trois jours, et des sorties d'un jour.
    const depart = a(de.entre(1, 3) | 0, de.entre(8, 21));
    const retour = depart + de.entre(6, 72) * H;
    const enVoyage = (at) => at >= depart - 5 * MIN && at <= retour + 5 * MIN;
    prevoir(depart, async () => { await absenter(true); });
    prevoir(depart + de.entre(5, 90) * S, () => aller(null));
    prevoir(retour, () => aller(de.parmi(['salon', 'couloir'])));
    prevoir(retour + de.entre(-60, 90) * S, () => absenter(false));
    // Qui vient arroser les plantes.
    if (retour - depart > 20 * H) {
        const visite = depart + de.entre(5, 15) * H;
        prevoir(visite, () => { aller('salon'); appuyer('bas/plafond'); });
        prevoir(visite + 20 * MIN, () => aller(null));
    }
    const chezLui = (at, faire) => { if (at > t && at < fin && !enVoyage(at)) prevoir(at, faire); };
    for (let n = 0; n < jours; n++) {
        const lever = a(n, de.entre(6.3, 9.2));
        for (const [i, piece] of ['couloir', 'salon', 'couloir', 'chambre', 'salon'].entries()) chezLui(lever + i * de.entre(1, 12) * MIN, () => aller(piece));
        if (de.chance(0.6)) chezLui(lever + de.entre(1, 20) * MIN, () => { if (vraie('haut/chevet').isActive) appuyer('haut/chevet'); });
        const sortie = a(n, de.entre(10, 13));
        const rentree = a(n, de.entre(16, 19));
        const dit = de.chance(0.3) || (avecPassants && n === 0);
        chezLui(sortie, async () => { if (dit) await absenter(true); aller(null); });
        // Le premier jour, à coup sûr : il rentre par une pièce écoutée, vide depuis longtemps, et le dit assez vite pour que le journal n'en dise rien.
        const neuve = (id) => !ignores.has(id) && !enPanne(CARTE_DE[id]) && passages[id].vide && !(t - passages[id].visite?.dernier < ENTRE_VISITES);
        const rentrer = () => {
            const piece = Object.keys(CARTE_DE).find(neuve);
            if ((!api || !piece) && t < rentree + 2 * H) return prevoir(t + MIN, rentrer);
            aller(piece ?? 'couloir');
            return prevoir(t + 2 * MIN, () => absenter(false));
        };
        if (avecPassants && n === 0) chezLui(rentree, rentrer);
        else chezLui(rentree, async () => { aller('couloir'); if (dit) await absenter(false); });
        if (dit && enVoyage(rentree) && !enVoyage(sortie)) prevoir(retour, () => absenter(false));
        for (let i = 0, at = rentree; i < 14; i++) {
            at += de.entre(0.5, 40) * MIN;
            if (at < a(n, 22.4)) chezLui(at, () => aller(de.parmi(['salon', 'salon', 'chambre', 'couloir'])));
        }
        const coucher = a(n, de.entre(22.4, 24.2));
        chezLui(coucher, () => aller('chambre'));
        if (de.chance(0.5)) {
            const nuit = a(n + 1, de.entre(1, 5));
            for (const [i, piece] of ['couloir', 'salon', 'couloir', 'chambre'].entries()) chezLui(nuit + i * de.entre(0.3, 3) * MIN, () => aller(piece));
        }
        // Le capteur perd quelqu'un d'immobile.
        for (let i = 0; i < 4; i++) {
            chezLui(a(n, de.entre(0, 24)), () => {
                const piece = habitant.oubli = habitant.piece;
                prevoir(t + de.entre(0.1, 15) * MIN, () => { if (habitant.oubli === piece) habitant.oubli = null; });
            });
        }
        const eveille = () => a(n, de.chance(0.3) ? de.entre(6.4, 9.5) : de.entre(16.5, 24.4));
        for (let i = 0; i < 4; i++) { const cle = de.parmi(cles); chezLui(eveille(), () => appuyer(cle)); }
        for (let i = 0; i < 4; i++) {
            const cle = de.parmi(cles);
            const reglages = de.parmi([{ isActive: true }, { isActive: false }, { isActive: true, brightness: 81 + (de.nombre() * 19 | 0) }, { brightness: 81 + (de.nombre() * 19 | 0), color: '#0000ff' }]);
            chezLui(eveille(), () => { if (!reglages.brightness || 'brightness' in vraie(cle)) return commander(cle, reglages); });
        }
        for (let i = 0; i < 3; i++) {
            const cible = de.parmi([...cles.map((cle) => ({ lamp: lampe(cle) })), { room: 'Salon' }, { room: 'Chambre' }]);
            const minutes = Math.ceil(de.entre(1, 90));
            chezLui(eveille(), () => compterAvant(cible, minutes));
        }
        if (de.chance(0.7)) {
            const [id, minutes, debut] = [de.parmi(['salon', 'salon', 'chambre', 'couloir']), Math.ceil(de.entre(1, 150)), eveille()];
            chezLui(debut, () => suspendre(id, minutes));
            if (de.chance(0.3)) chezLui(debut + de.entre(0.1, 1.2) * minutes * MIN, () => suspendre(id, null));
        }
        if (de.chance(0.6)) { const nom = de.parmi(Object.keys(AMBIANCES)); chezLui(eveille(), () => lancer(nom)); }
        if (de.chance(0.6)) chezLui(eveille(), () => { if (!serrure.isLocked) return; serrure.isLocked = false; serrure.ouverteA = t; dire('porte ouverte à la clé'); });
    }

    // À la voix, pour le lendemain, avant que la montée de minuit commence. Un tirage à part.
    const voix = hasard(graine + 7919);
    for (let n = 0; n < jours; n++) {
        const [soir, coupe, cle] = [a(n, voix.entre(17, 22)), voix.chance(0.3), voix.parmi(['haut/chevet', 'haut/chevet', 'bas/bande'])];
        const heures = [1, 2].map((i) => `0${6 + (voix.nombre() * 3 | 0)}:${10 + n * 2 + i}`);
        if (voix.chance(0.3)) continue;
        chezLui(soir, () => dicterReveil(jourA(n + 1), cle, coupe ? null : heures[0]));
        // Il change d'avis.
        if (voix.chance(0.3)) chezLui(soir + voix.entre(0.1, 10) * MIN, () => dicterReveil(jourA(n + 1), cle, heures[1]));
    }

    // Une lampe allumée, et sa carte sans réseau juste avant l'heure d'une ambiance ; parfois, quelqu'un appuie pendant la panne. Un tirage à part.
    const coupures = hasard(graine + 104729);
    for (const { horaire, at } of echeances) {
        if (horaire?.ambiance !== 'Bonne nuit' || coupures.chance(0.3)) continue;
        const [cle, d] = [coupures.parmi(cles), coupures.entre(0.5, 9) * MIN];
        const [avant, touche] = [coupures.entre(2, 40) * S, coupures.chance(0.3)];
        chezLui(at - avant - 10 * S, () => { if (!vraie(cle).isActive) appuyer(cle); });
        chezLui(at - avant, () => debrancher(lampe(cle).card, avant + d, false));
        if (touche) chezLui(at + coupures.entre(0.1, 0.9) * d, () => appuyer(cle));
    }

    // Un horaire sauté une fois, parfois rétabli ensuite. Un tirage à part.
    const sauts = hasard(graine + 1299709);
    for (const e of echeances) {
        const [estSaute, avant, estRetabli, reste] = [sauts.chance(0.2), sauts.entre(0.05, 20) * H, sauts.chance(0.4), sauts.entre(0.05, 0.9)];
        if (!e.horaire || !estSaute || e.at - avant <= t) continue;
        prevoir(e.at - avant, () => sauter(e, true));
        if (estRetabli) prevoir(e.at - avant * reste, () => { return sauter(e, false); });
    }

    // Une sortie du soir : au retour, la carte de la lampe simulée se tait, quelques secondes ou des heures, et l'API vient parfois de redémarrer,
    // avant ou pendant. Un tirage à part.
    for (let n = 0; n < jours; n++) {
        const [sort, sortie, rentree] = [soirees.chance(0.5), a(n, soirees.entre(17, 18.5)), a(n, soirees.entre(19.2, 22.3))];
        const [avant, d] = [soirees.entre(1, 90) * S, soirees.parmi([soirees.entre(1, 60) * S, soirees.entre(1, 40) * MIN, soirees.entre(1, 5) * H])];
        const [arretAvant, arretPendant, touche] = [soirees.chance(0.4), soirees.chance(0.4), soirees.chance(0.2)];
        const [arret, milieu, quand] = [soirees.entre(1, 20) * S, soirees.nombre(), soirees.nombre()];
        if (!sort) continue;
        chezLui(sortie, async () => { await absenter(true); aller(null); });
        chezLui(rentree - avant, () => {
            const cle = cles.find((une) => vraie(une).isActive && suivi[une].par.has('absence'));
            if (!absence.active || !cle) return;
            debrancher(lampe(cle).card, avant + d, false);
            if (touche) prevoir(t + avant + quand * d, () => appuyer(cle));
        });
        if (arretAvant) chezLui(rentree - arret - 2 * S, () => redemarrer(arret));
        if (arretPendant) chezLui(rentree + milieu * d, () => redemarrer(arret));
        // Le plus souvent, il ne le dit à l'appli qu'après quelques minutes.
        const oubli = avecPassants && passants.chance(0.75) ? passants.entre(0.2, 7) * MIN : 0;
        chezLui(rentree, async () => {
            aller(soirees.parmi(['salon', 'couloir', 'chambre']));
            if (oubli > 0) prevoir(t + oubli, () => absenter(false));
            else await absenter(false);
        });
    }

    // Un fichier de réglages remis au milieu de la semaine, puis celui du début, ou un autre : souvent au pire moment, pendant une montée, à l'heure d'un
    // horaire, une carte muette ou l'API à peine revenue. Un tirage à part.
    const remises = hasard(graine + 122949823);
    const demanderRemise = (fichier, apres) => (api && !aRemettre ? void (aRemettre = { fichier, apres }) : prevoir(t + 7 * S, () => demanderRemise(fichier, apres)));
    for (let n = 0; n < jours; n++) {
        for (let i = 0; i < 3; i++) {
            const e = remises.parmi(echeances.filter(({ at }) => at >= a(n, 0) && at < a(n + 1, 0)).concat({ at: a(n, 12) }));
            const at = remises.chance(0.4) ? a(n, remises.entre(0, 24)) : e.debut && remises.chance(0.7) ? remises.entre(e.debut, e.at) : e.at + remises.parmi([0, 1, remises.entre(-30, 30), remises.entre(0, 500)]) * S;
            const [fichier, apres, d] = [remises.chance(0.45) ? fichierDeBase : autreFichier(remises), remises.parmi([0, 1, 2, 3, 5, 8, 99]), remises.entre(5, 400) * S];
            const [malheur, sa, avant] = [remises.nombre(), remises.parmi(['bas', 'haut']), remises.entre(1, 40) * S];
            if (malheur < 0.25) prevoir(at - avant, () => debrancher(sa, avant + d, false));
            else if (malheur < 0.45) prevoir(at - avant, () => redemarrer(Math.max(S, avant - 2 * S)));
            prevoir(at, () => demanderRemise(fichier, apres));
            // Et l'API s'arrête juste après : ce qui restait à éteindre doit être en base.
            if (remises.chance(0.3)) prevoir(at + remises.entre(1, 60) * S, () => redemarrer(remises.entre(2, 60) * S));
        }
        // Le fichier sans la règle qui vient d'allumer une lampe, ou sans le réveil qui monte : la maison doit finir ce qu'elle a commencé.
        for (const [heureDebut, sorte] of [[remises.entre(0, 6), 'réveil'], [remises.entre(8, 20), 'règle']]) {
            const [limite, attente, apres, estDeplace] = [a(n, heureDebut + 5), remises.entre(0, 5) * MIN, remises.parmi([0, 1, 2, 99]), remises.chance(0.5)];
            const [muette, redemarre, d] = [remises.chance(0.4), remises.chance(0.4), remises.entre(5, 300) * S];
            const viser = () => {
                const cle = cles.find((une) => vraie(une).isActive && suivi[une].par.size === 1 && suivi[une].par.has(sorte) && (sorte === 'règle' || api?.Reveil.findAll().some(({ isRising, lamp: l, date }) => isRising && !date && nomDe(l) === une)));
                if (!cle || !api || aRemettre || absence.active) return void (t < limite && prevoir(t + MIN, viser));
                const deplacer = (r) => (estDeplace ? [{ ...r, time: `${r.time.slice(0, 3)}58` }] : []);
                const fichier = sorte === 'règle' ? { ...fichierDeBase, regles: fichierDeBase.regles.filter((r) => !nomme(cle)(r)) }
                    : { ...fichierDeBase, reveils: fichierDeBase.reveils.flatMap((r) => (nomDe(r.lamp) === cle ? deplacer(r) : [r])) };
                if (muette) debrancher(lampe(cle).card, d, false);
                demanderRemise(fichier, apres);
                if (redemarre) prevoir(t + d / 2, () => redemarrer(d / 3));
            };
            prevoir(a(n, heureDebut) + attente, viser);
        }
    }
    // Les pannes : la moitié au pire moment, autour d'une échéance.
    const pireMoment = () => {
        const e = de.parmi(echeances);
        return de.chance(0.5) ? a(0, de.entre(0, jours * 24)) : de.parmi([e.debut ?? e.at, e.at]) + de.entre(-60, 60) * S;
    };
    const duree = () => de.parmi([de.entre(1, 5) * S, de.entre(5, 60) * S, de.entre(1, 8) * MIN, de.entre(8, 40) * MIN]);
    for (let i = 0; i < jours * 2; i++) { const d = duree(); prevoir(pireMoment(), () => redemarrer(d)); }
    for (let i = 0; i < jours * 2; i++) {
        const [id, d, sansCourant] = [de.parmi(['bas', 'haut']), duree(), de.chance(0.3)];
        prevoir(pireMoment(), () => debrancher(id, d, sansCourant));
    }
    // La nuit du changement d'heure, l'API s'arrête autour de la ronde ou de l'heure doublée, parfois pour plus de dix minutes.
    for (let n = 0; n < jours; n++) {
        const minuit = a(n, 0);
        const [debut, d] = [minuit + nuits.entre(1.9, 3.2) * H, nuits.parmi([nuits.entre(5, 60) * S, nuits.entre(1, 9) * MIN, nuits.entre(11, 75) * MIN])];
        if (a(n + 1, 0) - minuit !== 24 * H && nuits.chance(0.8)) prevoir(debut, () => redemarrer(d));
    }
    // Du froid, du chaud, de l'humidité, des sondes et des cartes en panne, l'API qui redémarre au milieu, parfois plusieurs fois. Un tirage à part.
    const temps = hasard(graine + 32452843);
    const relancer = (debut, longueur) => {
        for (let i = 0, at = debut; i < 4; i++) {
            at += temps.entre(0.5, 20) * MIN;
            const d = temps.parmi([temps.entre(2, 90) * S, temps.entre(2, 15) * MIN]);
            if (at < debut + longueur) prevoir(at, () => redemarrer(d));
        }
    };
    for (let n = 0; n < jours; n++) {
        for (const [nom, normale, exagere, presque] of [
            ['temperature', 20, () => temps.entre(8, 14.9), () => temps.entre(15, 15.4)], ['humidity', 50, () => temps.entre(71, 95), () => temps.entre(68, 70)],
            ['temperature', 20, () => temps.entre(28.1, 38), () => temps.entre(27.6, 28)],
        ]) {
            const [piece, debut] = [temps.parmi(Object.keys(CARTE_DE)), a(n, temps.entre(0, 23))];
            const tirees = [temps.entre(5, 29), temps.entre(31, 60), temps.entre(60, 240)];
            // Le premier jour, de quoi prévenir à coup sûr ou presque : la vie la plus courte doit en voir.
            const d = (n === 0 ? tirees[2] : temps.parmi(tirees)) * MIN;
            const devenir = (at, valeur) => prevoir(at, () => { climat[piece][nom] = valeur; dire(`${piece} : ${nom} ${valeur.toFixed(1)}`); });
            devenir(debut, exagere());
            // Autour du seuil, sans vraiment revenir.
            if (temps.chance(0.5)) {
                const milieu = debut + temps.entre(0.1, 0.8) * d;
                devenir(milieu, presque());
                devenir(milieu + temps.entre(0.02, 0.15) * d, exagere());
            }
            devenir(debut + d, normale);
            if (temps.chance(0.5)) relancer(debut, d);
            if (temps.chance(0.4)) { const longueur = temps.entre(0.2, 50) * MIN; prevoir(debut + temps.entre(0, 1) * d, () => debrancher(CARTE_DE[piece], longueur, false)); }
            // L'autre sonde de la pièce, parfois.
            if (temps.chance(0.4)) {
                const [cassee, at, longueur] = [temps.parmi(['temperature', 'humidity']), debut + temps.entre(-0.2, 0.8) * d, temps.entre(2, 90) * MIN];
                prevoir(at, () => { climat[piece].cassees.add(cassee); compter('sonde en panne'); dire(`${piece} : ${cassee} ne se lit plus`); });
                prevoir(at + longueur, () => { climat[piece].cassees.delete(cassee); dire(`${piece} : ${cassee} se lit à nouveau`); });
            }
        }
        if (temps.chance(0.5)) {
            const [id, debut, longueur] = [temps.parmi(['bas', 'haut']), a(n, temps.entre(0, 23)), temps.entre(9, 90) * MIN];
            prevoir(debut, () => debrancher(id, longueur, false));
            if (temps.chance(0.6)) relancer(debut, longueur);
        }
    }
    // Une fenêtre s'ouvre : la pièce se refroidit peu à peu, puis se réchauffe une fois refermée, au bout de quelques minutes ou de quelques heures. Un tirage à part.
    const fenetres = hasard(graine + 160481183);
    for (let n = 0; avecFenetres && n < jours; n++) {
        const [piece, debut, bas] = [fenetres.parmi(Object.keys(CARTE_DE)), a(n, fenetres.entre(0, 21)), n === 0 ? fenetres.entre(8, 15) : fenetres.entre(8, 17.5)];
        const tirees = [fenetres.entre(4, 60) * MIN, fenetres.parmi([fenetres.entre(0, 12), fenetres.entre(12, 150)]) * MIN];
        // Le premier jour, à coup sûr : l'API redémarre entre la chute et l'alerte.
        const [[chute, ouverte], retour] = [n === 0 ? [10 * MIN, 60 * MIN] : tirees, fenetres.entre(3, 60) * MIN];
        const glisser = (at, duree, de, vers) => {
            for (let i = 1; i <= Math.ceil(duree / MIN); i++) {
                const valeur = dixieme(de + (vers - de) * Math.min(1, i * MIN / duree));
                prevoir(at + i * MIN, () => { climat[piece].temperature = valeur; });
            }
        };
        prevoir(debut, () => { compter('fenêtre ouverte'); dire(`${piece} : fenêtre ouverte, vers ${bas.toFixed(1)} en ${Math.round(chute / MIN)} min`); });
        glisser(debut, chute, 20, bas);
        prevoir(debut + chute + ouverte, () => dire(`${piece} : fenêtre refermée`));
        glisser(debut + chute + ouverte, retour, bas, 20);
        if (n === 0) prevoir(debut + 12 * MIN, () => redemarrer(20 * S));
        else if (fenetres.chance(0.5)) prevoir(debut + fenetres.entre(0, 1.2) * (chute + ouverte), () => redemarrer(fenetres.parmi([fenetres.entre(2, 90) * S, fenetres.entre(2, 15) * MIN])));
        else if (fenetres.chance(0.5)) { const longueur = fenetres.entre(0.2, 20) * MIN; prevoir(debut + fenetres.entre(0, 1.2) * (chute + ouverte), () => debrancher(CARTE_DE[piece], longueur, false)); }
    }
    // La serrure muette et le robot bloqué, assez longtemps pour prévenir ou pas, l'API qui redémarre au milieu. Un tirage à part.
    const ennuis = hasard(graine + 49979687);
    const taire = (d) => { serrure.muette = true; dire('la serrure se tait'); prevoir(t + d, () => { serrure.muette = false; serrure.parleDepuis = t; dire('la serrure répond'); }); };
    const coincer = (d) => {
        robot.capot = true;
        robot.block('brosse coincée');
        dire('le robot se bloque');
        prevoir(t + d, () => { robot.capot = false; robot.release(); robot.dock(); dire('le robot est dégagé'); });
    };
    for (let n = 0; n < jours; n++) {
        for (const [faire, juste] of [[taire, 10], [coincer, 2]]) {
            const [debut, d, redemarre, milieu] = [a(n, ennuis.entre(0, 22)), ennuis.parmi([0.3, 0.9, 1.3, 4, 9]) * juste * MIN, ennuis.chance(0.5), ennuis.entre(0, 1)];
            // Le premier jour, de quoi prévenir à coup sûr.
            const duree = n === 0 ? 4 * juste * MIN : d;
            prevoir(debut, () => faire(duree));
            if (redemarre) prevoir(debut + milieu * duree, () => redemarrer(ennuis.entre(2, 90) * S));
        }
    }
    // Chaud ou humide juste assez pour lancer une prise, sans alerte ; des gestes, des pannes, une pause, un départ ou un redémarrage au milieu. Un tirage à part.
    const airDuJour = hasard(graine + 67867967);
    const lasse = hasard(graine + 86028121);
    // Une prise qui tourne au moment de partir en voyage, allumée à la main.
    const oubliee = lasse.parmi(clesPrises);
    chezLui(depart - 6 * MIN, () => { if (!vraiePrise(oubliee).isActive) appuyerPrise(oubliee); });
    // Une prise allumée puis oubliée des heures, un redémarrage ou une carte muette au milieu, parfois quand elle devait prévenir. Un tirage à part.
    const distrait = hasard(graine + 49979687);
    for (let n = 0; n < jours; n++) {
        const [cle, debut, duree, auBouton] = [distrait.parmi(clesPrises), a(n, distrait.entre(1, 18)), distrait.entre(1.5, 5) * H, distrait.chance(0.5)];
        const [malheur, longueur] = [distrait.nombre(), distrait.parmi([distrait.entre(5, 60) * S, distrait.entre(5, 40) * MIN])];
        const milieu = debut + (distrait.chance(0.5) ? distrait.entre(0.1, 0.9) * duree : PRISE_OUBLIEE * H - distrait.entre(0, 1) * longueur);
        chezLui(debut, () => { if (!vraiePrise(cle).isActive) return auBouton ? appuyerPrise(cle) : commanderPrise(cle, true); });
        if (malheur < 0.4) prevoir(milieu, () => redemarrer(longueur));
        else if (malheur < 0.8) prevoir(milieu, () => debrancher(lampe(cle).card, longueur, false));
        chezLui(debut + duree, () => { if (vraiePrise(cle).isActive) return auBouton ? commanderPrise(cle, false) : appuyerPrise(cle); });
    }
    // Une prise qui tourne à l'heure de « Bonne nuit », qui l'éteint : carte muette, redémarrage, bouton ou appli au milieu, ou rallumée après. Un tirage à part.
    const veillee = hasard(graine + 32452843);
    const heureDeNuit = HORAIRES.find(({ ambiance }) => ambiance === 'Bonne nuit').time;
    for (let n = 0; n < jours; n++) {
        const cle = nomDe(veillee.parmi(AMBIANCES_DE_BASE['Bonne nuit'].plugsOff));
        const at = premier(`${jourA(n)} ${heureDeNuit}`);
        const [malheur, avance, duree, auDoigt] = [veillee.nombre(), veillee.entre(3, 100) * S, veillee.entre(0.5, 12) * MIN, veillee.chance(0.3)];
        chezLui(at - veillee.entre(3, 50) * MIN, () => { if (!vraiePrise(cle).isActive) appuyerPrise(cle); });
        if (auDoigt) chezLui(at - veillee.entre(0.5, 3) * MIN, () => lancer('Bonne nuit'));
        if (malheur < 0.5) chezLui(at - avance, () => debrancher(lampe(cle).card, avance + duree, false));
        else if (malheur < 0.65) chezLui(at - avance, () => redemarrer(avance + duree / 4));
        if (malheur < 0.1) chezLui(at + duree / 2, () => appuyerPrise(cle));
        else if (malheur < 0.2) chezLui(at + duree / 2, () => commanderPrise(cle, true));
        if (veillee.chance(0.3)) chezLui(at + veillee.entre(0.2, 20) * MIN, () => { if (!vraiePrise(cle).isActive) appuyerPrise(cle); });
    }
    for (let n = 0; n < jours; n++) {
        for (const [i, regle] of AIRS_DE_BASE.entries()) {
            const { sensor, plug, measure, above } = regle;
            const cle = nomDe(plug);
            const [debut, d] = [a(n, airDuJour.entre(0.5, 22)), (n === 0 ? airDuJour.entre(40, 120) : airDuJour.parmi([airDuJour.entre(0.3, 2), airDuJour.entre(5, 40), airDuJour.entre(40, 200)])) * MIN];
            const [normale, recul] = [measure === 'temperature' ? 20 : 50, RECUL[measure]];
            const devenir = (at, valeur) => prevoir(at, () => { climat[sensor.id][measure] = valeur; dire(`${sensor.id} : ${measure} ${valeur.toFixed(1)}`); });
            const aUnMoment = () => debut + airDuJour.entre(-0.05, 1.2) * d;
            devenir(debut, above + airDuJour.entre(0.2, 1.8));
            // Sous le seuil sans être vraiment redescendu, ou redescendu moins d'une minute.
            if (airDuJour.chance(0.4)) { const at = aUnMoment(); devenir(at, above - airDuJour.entre(0.1, 0.8) * recul); devenir(at + airDuJour.entre(0.2, 6) * MIN, above + 1); }
            if (airDuJour.chance(0.4)) { const at = aUnMoment(); devenir(at, normale); devenir(at + airDuJour.entre(5, 50) * S, above + 1); }
            devenir(debut + 1.25 * d, normale);
            for (let j = 0; j < 2; j++) {
                const [at, geste, isActive] = [aUnMoment(), airDuJour.nombre(), airDuJour.chance(0.5)];
                if (geste < 0.3) chezLui(at, () => appuyerPrise(cle));
                else if (geste < 0.6) chezLui(at, () => commanderPrise(cle, isActive));
                // L'ordre de l'appli se perd : la carte vient de se taire.
                else if (geste < 0.75) chezLui(at, () => { debrancher(plug.card, 30 * S, false); return commanderPrise(cle, isActive); });
            }
            // Le bruit le lasse : il éteint ce qui tourne, alors que la pièce le demande encore.
            const [quandLasse, auBouton] = [debut + lasse.entre(0.3, 0.9) * d, lasse.chance(0.5)];
            if (n === 0 || lasse.chance(0.5)) chezLui(quandLasse, () => { if (vraiePrise(cle).isActive) return auBouton ? appuyerPrise(cle) : commanderPrise(cle, false); });
            const [malheur, at, longueur] = [airDuJour.nombre(), aUnMoment(), airDuJour.parmi([airDuJour.entre(3, 60) * S, airDuJour.entre(1, 9) * MIN, airDuJour.entre(9, 40) * MIN])];
            if (malheur < 0.2) prevoir(at, () => debrancher(plug.card, longueur, airDuJour.chance(0.5)));
            else if (malheur < 0.4) prevoir(at, () => redemarrer(longueur));
            else if (malheur < 0.55) prevoir(at, async () => { for (const id of ['bas', 'haut']) debrancher(id, longueur, true); await redemarrer(longueur); });
            else if (malheur < 0.7) {
                prevoir(at, () => { climat[sensor.id].cassees.add(measure); compter('sonde en panne'); dire(`${sensor.id} : ${measure} ne se lit plus`); });
                prevoir(at + longueur, () => { climat[sensor.id].cassees.delete(measure); dire(`${sensor.id} : ${measure} se lit à nouveau`); });
                if (airDuJour.chance(0.5)) prevoir(at + airDuJour.entre(0.1, 0.9) * longueur, () => redemarrer(10 * S));
            } else if (malheur < 0.85) {
                const [piece, minutes] = [airDuJour.parmi([sensor.id, PRISES[plug.card].find(({ id }) => id === plug.id).room.toLowerCase()]), Math.ceil(airDuJour.entre(1, 60))];
                chezLui(at, () => suspendre(piece, minutes));
                if (airDuJour.chance(0.5)) prevoir(at + airDuJour.entre(0.1, 1) * minutes * MIN, () => redemarrer(airDuJour.entre(2, 30) * S));
            }
            if (airDuJour.chance(0.25)) {
                const [quand, reprise, changes] = [aUnMoment(), airDuJour.entre(0.2, 60) * MIN, airDuJour.chance(0.5) ? { isEnabled: false } : { above: above + airDuJour.parmi([-1, 1, 3]) }];
                prevoir(quand, () => changerAir(i, changes));
                const reprendre = () => (api ? changerAir(i, { isEnabled: true, above }) : prevoir(t + MIN, reprendre));
                prevoir(quand + reprise, reprendre);
            }
        }
    }
    // « Éteins le ventilateur dans… » : une prise allumée à la main ou par une règle, sa carte muette ou l'API arrêtée à l'heure dite. Un tirage à part.
    const minuteur = hasard(graine + 104395369);
    for (let n = 0; n < jours; n++) {
        for (let i = 0; i < 4; i++) {
            const [cle, minutes, debut] = [minuteur.parmi(clesPrises), Math.ceil(minuteur.entre(1, 60)), a(n, minuteur.entre(0.5, 23))];
            // Le premier jour, à coup sûr : l'ordre d'arrêt part vers une carte qui vient de se taire, et se perd.
            const [doitLancer, malheur, avance, longueur] = n === 0 && i < 2 ? [true, 0, 2 * S, 90 * S] : [minuteur.chance(0.7), minuteur.nombre(), minuteur.entre(0, 6) * S, minuteur.parmi([minuteur.entre(5, 60) * S, minuteur.entre(1, 9) * MIN, minuteur.entre(10, 20) * MIN])];
            if (doitLancer) chezLui(debut - 30 * S, () => { if (!vraiePrise(cle).isActive) return commanderPrise(cle, true); });
            chezLui(debut, async () => {
                const m = await arreterDans(cle, minutes);
                if (!m) return;
                if (malheur < 0.3) prevoir(m.at - avance, () => debrancher(lampe(cle).card, longueur, false));
                else if (malheur < 0.5) prevoir(m.at - avance, () => redemarrer(longueur));
                else if (malheur < 0.6) prevoir(t + minuteur.entre(0.2, 0.9) * minutes * MIN, () => demander(async () => {
                    if (!m.vivante) return;
                    finir(m);
                    api.Minuterie.remove(m.id);
                    dire('minuterie de prise annulée');
                }));
                else if (malheur < 0.7) prevoir(t + minuteur.entre(0.2, 0.9) * minutes * MIN, () => appuyerPrise(cle));
            });
        }
    }
    // « Allume le ventilateur pendant… » : la carte se tait juste après l'ordre, ou l'une des deux manque à l'heure dite, des minutes ou plus d'un quart d'heure. Un tirage à part.
    const presse = hasard(graine + 122949823);
    for (let n = 0; n < jours; n++) {
        for (let i = 0; i < 3; i++) {
            const [cle, minutes, debut] = [presse.parmi(clesPrises), Math.ceil(presse.entre(1, 45)), a(n, presse.entre(0.5, 23))];
            // Le premier jour, à coup sûr : la carte se tait avant l'heure dite, et longtemps après.
            const [malheur, avance, longueur] = n === 0 && i < 2 ? [0.3, 5 * S, 3 * MIN] : [presse.nombre(), presse.entre(0, 40) * S, presse.parmi([presse.entre(5, 60) * S, presse.entre(1, 9) * MIN, presse.entre(10, 40) * MIN])];
            chezLui(debut, async () => {
                const m = await arreterDans(cle, minutes, true);
                if (!m) return;
                if (malheur < 0.2) prevoir(t + presse.parmi([0, 1, 2, 4, 6]) * S, () => debrancher(lampe(cle).card, longueur, false));
                else if (malheur < 0.5) prevoir(m.at - avance, () => debrancher(lampe(cle).card, longueur, false));
                else if (malheur < 0.7) prevoir(m.at - avance, () => redemarrer(longueur));
                else if (malheur < 0.8) prevoir(t + presse.entre(0.2, 0.9) * minutes * MIN, () => appuyerPrise(cle));
            });
        }
    }
    // Une vraie coupure : tout s'arrête et tout revient ensemble.
    for (let i = 0; i < 2; i++) {
        const d = duree();
        prevoir(pireMoment(), async () => { for (const id of ['bas', 'haut']) debrancher(id, d, true); await redemarrer(d); });
    }
    for (let i = 0; i < 2; i++) {
        const d = duree();
        prevoir(pireMoment(), () => { serrure.muette = true; prevoir(t + d, () => { serrure.muette = false; serrure.parleDepuis = t; }); });
        prevoir(pireMoment(), () => { robot.capot = true; robot.block('brosse coincée'); prevoir(t + d, () => { robot.capot = false; robot.release(); robot.dock(); }); });
    }

    let bout = fin;
    if (scene) {
        agenda.length = 0;
        echeances.forEach(prevoirTout);
        bout = scene({ prevoir, moment: (texte) => Clock.dateOf(texte), aller, appuyer, vraie, remettre: (changer) => demanderRemise(changer(structuredClone(fichierDeBase)), 99) });
    }

    // ---- Le temps passe : à la seconde quand il se passe quelque chose, par pas de 4 s (moins qu'une carte hors ligne) sinon.
    const erreurs = mock.method(console, 'error', () => {});
    // La soirée simulée se tire au sort de là : la même graine doit rejouer la même.
    const tirage = mock.method(crypto, 'randomUUID', () => `soirée ${graine} ${t}`);
    let pas = 0;
    try {
        while (t < bout) {
            agenda.sort((x, y) => x.at - y.at);
            const suivant = agenda[0]?.at ?? Infinity;
            t = Math.max(t + S, Math.min(t + (t < agiteJusqua ? S : 4 * S), suivant));
            mock.timers.setTime(t);
            for (; agenda.length > 0 && agenda[0].at <= t; agiteJusqua = t + 20 * S) {
                await agenda.shift().faire();
                agenda.sort((x, y) => x.at - y.at);
            }
            // Juste avant que la maison agisse : ce qu'elle va faire dans l'instant doit y être aussi.
            if (api && t < agiteJusqua) lireAnnonce();
            const avant = Object.fromEntries(cles.map((cle) => [cle, { ...vraie(cle) }]));
            const prisesAvant = Object.fromEntries(clesPrises.map((cle) => [cle, vraiePrise(cle).isActive]));
            jugerAir();
            const echanger = async () => {
                for (const c of de.chance(0.5) ? [cartes.bas, cartes.haut] : [cartes.haut, cartes.bas]) {
                    for (let i = 0; i < 4 && t >= c.prochain; i++) c.prochain = t + await c.sync().catch(() => 5 * S);
                }
            };
            const tourner = async () => { if (api) await Promise.all(api.Horloge.RUNS.map((run) => run())); };
            const vivreUnPas = async () => { for (const faire of de.chance(0.5) ? [echanger, tourner] : [tourner, echanger]) await faire(); };
            if (api && aRemettre) {
                const remise = aRemettre;
                aRemettre = null;
                await remettre(remise, vivreUnPas);
                agiteJusqua = t + 20 * S;
            } else await vivreUnPas();
            for (const cle of cles) {
                changement(cle, avant[cle], vraie(cle));
                if (avant[cle].isActive !== vraie(cle).isActive) agiteJusqua = t + 20 * S;
            }
            for (const cle of clesPrises) {
                changementPrise(cle, prisesAvant[cle], vraiePrise(cle).isActive);
                if (prisesAvant[cle] !== vraiePrise(cle).isActive) agiteJusqua = t + 20 * S;
            }
            surveiller();
            // Pendant une montée aussi : la base suit chaque marche.
            if (api && (t < agiteJusqua || ++pas % 50 === 0 || api.Reveil.findAll().some(({ isRising }) => isRising))) await poser();
        }
        if (api) {
            await verifierMarches();
            await verifierFenetres();
            await arreter();
        }
    } finally {
        erreurs.mock.restore();
        tirage.mock.restore();
    }
    return { contradictions, vecu };
};
