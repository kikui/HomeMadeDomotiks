// Mesure les erreurs de la commande vocale, avec les vrais modèles et le vrai code, sur des voix d'exemple :
//   - Speech-MASSIVE (FBK, CC BY-NC-SA 4.0) : de vraies personnes, chacune avec son micro, qui parlent à un assistant ;
//   - Piper : trois modèles de voix de synthèse libres (CC0, CC BY, CC BY-SA) qui disent les ordres de cette maison.
//   npm run voix:installer && npm run voix:mesurer      tout : 1 h 15 la première fois (1 Go téléchargé, gardé dans API/modeles), 1 min ensuite
//   npm run voix:mesurer -- air pieges                  ces parties seulement (`--liste` les donne toutes)
//   npm run voix:mesurer -- air --neufs                 redites d'abord : des sons que le code n'a jamais écoutés
// Arrêtée avant la fin, la même commande reprend où elle en était. Seul ce qui comprend a changé : les mêmes sons ne sont pas réécoutés.
// Rien de tout cela n'est dans le dépôt : Speech-MASSIVE n'est pas pour un usage commercial.
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs, promisify } = require('node:util');

process.env.TOKEN_SECRET ||= 'inutile';
const config = require('../config');
const { readWav, SAMPLE_RATE } = require('../src/helpers/wav');
const Voix = require('../src/models/voix.model');
const { understand } = require('../src/voix/comprendre');
const { hear } = require('../src/voix/entendre');
const { LocalEar } = require('../src/voix/local');
const Ecoutes = require('./ecoutes-mesure');
const Reprise = require('./reprise-mesure');

const DATA = path.join(config.VOIX_MODELES, 'mesure');
const MASSIVE = 'https://huggingface.co/datasets/FBK-MT/Speech-MASSIVE/resolve/ff792febc16187a21e5bca38fb02a55daf91dc05/fr-FR';
// La partie « validation » : la grammaire de comprendre.js vient des phrases écrites de la partie « train ». Pour des voix jamais
// écoutées pendant la mise au point, prendre un morceau de « train » (train-0000N-of-00009).
const SHARDS = ['validation-00000-of-00002', 'validation-00001-of-00002'];
const PIPER = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models';
const SYNTHETIC = [
    { name: 'vits-piper-fr_FR-siwis-medium', sha256: '375909aa30842b3a4efa10b1beb1d761af792960ae6873b4d53889f96c66195b', speakers: 1 },
    { name: 'vits-piper-fr_FR-upmc-medium', sha256: 'e9830a331a16f6cc5ef3116a287065e015d3495c3f56b974889a266da7f89a7f', speakers: 2 },
    { name: 'vits-piper-fr_FR-gilles-low', sha256: '9f4fdd2650f52638e5d890d330b4ee3a30fc6bb91d6ae6f37e639d0f474bc521', speakers: 1 },
];
// Les 30 premières voix ont servi à choisir le modèle et le seuil : les erreurs se mesurent sur les suivantes.
const TUNING_SPEAKERS = 30;
const MIN_PHRASES = 25;
const ORDERS_PER_SPEAKER = 12;
const OFF_TOPIC = 200;

const lamp = (id, name, room = null) => ({ card: 'maison', id, name, room, isActive: true, color: '#ffffff', brightness: 50, wanted: null, isOnline: true });
const sensor = (room) => ({ card: 'maison', id: room, room, measures: { presence: false, temperature: 20, humidity: 50 }, isOnline: true });
// Les pièces dont parle Speech-MASSIVE.
const BIG_HOUSE = {
    lamps: [['Lumière du salon', 'Salon'], ['Lumière de la cuisine', 'Cuisine'], ['Lumière de la chambre', 'Chambre'],
        ['Lumière de la salle de bain', 'Salle de bain'], ['Lampe de bureau', 'Bureau'], ['Lampe de chevet', 'Chambre'],
        ['Lumière du couloir', 'Couloir'], ['Lumière du garage', 'Garage']].map(([name, room], i) => lamp(`l${i}`, name, room)),
    ambiances: [{ id: 'nuit', name: 'Bonne nuit' }, { id: 'film', name: 'Soirée film' }],
    sensors: ['Salon', 'Cuisine', 'Chambre', 'Salle de bain', 'Bureau'].map(sensor),
};
// La maison de la démo, et chaque ordre : écrit, prononcé (sherpa-onnx 2 ne sait plus passer du texte aux sons), et ce qu'il doit y faire.
const DEMO = {
    lamps: [{ ...lamp('plafond', 'Plafonnier', 'Salon'), color: null, brightness: null }, lamp('chevet', 'Lampe de chevet', 'Chambre'), lamp('bande', 'Bande LED', 'Salon')],
    ambiances: BIG_HOUSE.ambiances,
    sensors: ['Salon', 'Chambre', 'Salle de bain'].map(sensor),
    plugs: [['ventilateur', 'Ventilateur', 'Salon', 'fan'], ['deshumidificateur', 'Déshumidificateur', 'Salle de bain', 'dehumidifier']]
        .map(([id, name, room, kind]) => ({ card: 'maison', id, name, room, kind, isActive: false, wanted: null, isOnline: true })),
};
const on = { isActive: true };
const off = { isActive: false };
const ORDERS = [
    ['Allume le plafonnier.', 'alˈym lə plafɔnjˈe.', { plafond: on }],
    ['Éteins le plafonnier.', 'etˈɛ̃ lə plafɔnjˈe.', { plafond: off }],
    ['Allume la lampe de chevet.', 'alˈym la lˈɑ̃p də ʃəvˈɛ.', { chevet: on }],
    ['Éteins le chevet.', 'etˈɛ̃ lə ʃəvˈɛ.', { chevet: off }],
    ['Allume la bande.', 'alˈym la bˈɑ̃d.', { bande: on }],
    ['Éteins la bande.', 'etˈɛ̃ la bˈɑ̃d.', { bande: off }],
    ['Allume tout.', 'alˈym tˈu.', { plafond: on, chevet: on, bande: on }],
    ['Éteins tout.', 'etˈɛ̃ tˈu.', { plafond: off, chevet: off, bande: off }],
    ['Éteins toutes les lumières.', 'etˈɛ̃ tˈut le lymjˈɛʁ.', { plafond: off, chevet: off, bande: off }],
    ['Éteins le plafonnier et le chevet.', 'etˈɛ̃ lə plafɔnjˈe e lə ʃəvˈɛ.', { plafond: off, chevet: off }],
    ['Mets la bande en bleu.', 'mˈɛ la bˈɑ̃d ɑ̃ blˈø.', { bande: { ...on, color: '#0000ff' } }],
    ['Mets la bande en rouge.', 'mˈɛ la bˈɑ̃d ɑ̃ ʁˈuʒ.', { bande: { ...on, color: '#ff0000' } }],
    ['Mets la bande à vingt pour cent.', 'mˈɛ la bˈɑ̃d a vˈɛ̃ puʁ sˈɑ̃.', { bande: { ...on, brightness: 20 } }],
    ['Règle le chevet à quatre-vingts pour cent.', 'ʁˈɛɡl lə ʃəvˈɛ a katʁəvˈɛ̃ puʁ sˈɑ̃.', { chevet: { ...on, brightness: 80 } }],
    ['Baisse la lumière.', 'bˈɛs la lymjˈɛʁ.', { chevet: { ...on, brightness: 25 }, bande: { ...on, brightness: 25 } }],
    ['Bonne nuit.', 'bˈɔn nyˈi.', 'nuit'],
    ['Soirée film.', 'swaʁˈe fˈilm.', 'film'],
    ['Lance l’ambiance soirée film.', 'lˈɑ̃s lɑ̃bjˈɑ̃s swaʁˈe fˈilm.', 'film'],
    ['Mets l’ambiance bonne nuit.', 'mˈɛ lɑ̃bjˈɑ̃s bˈɔn nyˈi.', 'nuit'],
    ['Ouvre la porte.', 'ˈuvʁ la pˈɔʁt.', 'porte:open'],
    ['Déverrouille la porte.', 'devɛʁˈuj la pˈɔʁt.', 'porte:open'],
    ['Verrouille la porte.', 'vɛʁˈuj la pˈɔʁt.', 'porte:lock'],
    ['Ferme la porte.', 'fˈɛʁm la pˈɔʁt.', 'porte:lock'],
];

// D'autres façons de le dire. À partir de « Allume la bande en jaune », jamais écoutées pendant la mise au point : si elles vont nettement
// moins bien, c'est que la grammaire a appris la liste par cœur.
const OTHER_ORDERS = [
    ['Éteins la lampe de chevet.', 'etˈɛ̃ la lˈɑ̃p də ʃəvˈɛ.', { chevet: off }],
    ['Allume le chevet.', 'alˈym lə ʃəvˈɛ.', { chevet: on }],
    ['Allume toutes les lumières.', 'alˈym tˈut le lymjˈɛʁ.', { plafond: on, chevet: on, bande: on }],
    ['Mets la bande en vert.', 'mˈɛ la bˈɑ̃d ɑ̃ vˈɛʁ.', { bande: { ...on, color: '#00ff00' } }],
    ['Mets la bande à cinquante pour cent.', 'mˈɛ la bˈɑ̃d a sɛ̃kˈɑ̃t puʁ sˈɑ̃.', { bande: { ...on, brightness: 50 } }],
    ['Baisse la bande.', 'bˈɛs la bˈɑ̃d.', { bande: { ...on, brightness: 25 } }],
    ['Augmente la lumière.', 'oɡmˈɑ̃t la lymjˈɛʁ.', { chevet: { ...on, brightness: 75 }, bande: { ...on, brightness: 75 } }],
    ['Éteins la bande et le plafonnier.', 'etˈɛ̃ la bˈɑ̃d e lə plafɔnjˈe.', { bande: off, plafond: off }],
    ['Lance l’ambiance bonne nuit.', 'lˈɑ̃s lɑ̃bjˈɑ̃s bˈɔn nyˈi.', 'nuit'],
    ['Ferme la porte à clé.', 'fˈɛʁm la pˈɔʁt a klˈe.', 'porte:lock'],
    ['Ouvre la porte d’entrée.', 'ˈuvʁ la pˈɔʁt dɑ̃tʁˈe.', 'porte:open'],
    ['Allume la bande en jaune.', 'alˈym la bˈɑ̃d ɑ̃ ʒˈon.', { bande: { ...on, color: '#ffd000' } }],
    ['Mets les lumières en violet.', 'mˈɛ le lymjˈɛʁ ɑ̃ vjolˈɛ.', { chevet: { ...on, color: '#7a00ff' }, bande: { ...on, color: '#7a00ff' } }],
    ['Le chevet à dix pour cent.', 'lə ʃəvˈɛ a dˈis puʁ sˈɑ̃.', { chevet: { ...on, brightness: 10 } }],
    ['Augmente le chevet.', 'oɡmˈɑ̃t lə ʃəvˈɛ.', { chevet: { ...on, brightness: 75 } }],
    ['Allume le plafonnier et la bande.', 'alˈym lə plafɔnjˈe e la bˈɑ̃d.', { plafond: on, bande: on }],
    ['Éteins toutes les lampes.', 'etˈɛ̃ tˈut le lˈɑ̃p.', { plafond: off, chevet: off, bande: off }],
    ['Mode soirée film.', 'mˈɔd swaʁˈe fˈilm.', 'film'],
    ['Peux-tu éteindre le plafonnier ?', 'pˈø ty etˈɛ̃dʁ lə plafɔnjˈe?', { plafond: off }],
    ['Verrouille la porte d’entrée.', 'vɛʁˈuj la pˈɔʁt dɑ̃tʁˈe.', 'porte:lock'],
    ['Peux-tu ouvrir la porte ?', 'pˈø ty uvʁˈiʁ la pˈɔʁt?', 'porte:open'],
];
// Une pièce entière, ou une lampe dans sa pièce.
const ROOM_ORDERS = [
    ['Éteins le salon.', 'etˈɛ̃ lə salˈɔ̃.', { plafond: off, bande: off }],
    ['Allume le salon.', 'alˈym lə salˈɔ̃.', { plafond: on, bande: on }],
    ['Éteins la chambre.', 'etˈɛ̃ la ʃˈɑ̃bʁ.', { chevet: off }],
    ['Allume la chambre.', 'alˈym la ʃˈɑ̃bʁ.', { chevet: on }],
    ['Éteins les lumières du salon.', 'etˈɛ̃ le lymjˈɛʁ dy salˈɔ̃.', { plafond: off, bande: off }],
    ['Allume la lumière de la chambre.', 'alˈym la lymjˈɛʁ də la ʃˈɑ̃bʁ.', { chevet: on }],
    ['Baisse la lumière du salon.', 'bˈɛs la lymjˈɛʁ dy salˈɔ̃.', { bande: { ...on, brightness: 25 } }],
    ['Mets le salon en bleu.', 'mˈɛ lə salˈɔ̃ ɑ̃ blˈø.', { bande: { ...on, color: '#0000ff' } }],
    ['Éteins le salon et la chambre.', 'etˈɛ̃ lə salˈɔ̃ e la ʃˈɑ̃bʁ.', { plafond: off, bande: off, chevet: off }],
    ['Allume le plafonnier du salon.', 'alˈym lə plafɔnjˈe dy salˈɔ̃.', { plafond: on }],
];
// Lancer une ambiance, de toutes les façons admises (`isLaunch`, comprendre.js).
const AMBIANCE_ORDERS = [
    ['Mets bonne nuit.', 'mˈɛ bˈɔn nyˈi.', 'nuit'],
    ['Lance bonne nuit.', 'lˈɑ̃s bˈɔn nyˈi.', 'nuit'],
    ['Lance la soirée film.', 'lˈɑ̃s la swaʁˈe fˈilm.', 'film'],
    ['Passe en mode soirée film.', 'pˈas ɑ̃ mˈɔd swaʁˈe fˈilm.', 'film'],
    ['Peux-tu lancer bonne nuit ?', 'pˈø ty lɑ̃sˈe bˈɔn nyˈi?', 'nuit'],
    ['Est-ce que tu peux mettre l’ambiance soirée film ?', 'ɛs kə ty pˈø mˈɛtʁ lɑ̃bjˈɑ̃s swaʁˈe fˈilm?', 'film'],
    ['Bonne nuit, s’il te plaît.', 'bˈɔn nyˈi, sil tə plˈɛ.', 'nuit'],
    ['Je voudrais l’ambiance bonne nuit.', 'ʒə vudʁˈɛ lɑ̃bjˈɑ̃s bˈɔn nyˈi.', 'nuit'],
];
// Une prise, par son nom. L'effet : `prise:<prises>:<on ou off>`.
const PLUG_ORDERS = [
    ['Allume le ventilateur.', 'alˈym lə vɑ̃tilatˈœʁ.', 'prise:ventilateur:on'],
    ['Éteins le ventilateur.', 'etˈɛ̃ lə vɑ̃tilatˈœʁ.', 'prise:ventilateur:off'],
    ['Allume le déshumidificateur.', 'alˈym lə dezymidifikatˈœʁ.', 'prise:deshumidificateur:on'],
    ['Éteins le déshumidificateur.', 'etˈɛ̃ lə dezymidifikatˈœʁ.', 'prise:deshumidificateur:off'],
    ['Allume le ventilateur du salon.', 'alˈym lə vɑ̃tilatˈœʁ dy salˈɔ̃.', 'prise:ventilateur:on'],
    ['Éteins le déshumidificateur de la salle de bain.', 'etˈɛ̃ lə dezymidifikatˈœʁ də la sˈal də bˈɛ̃.', 'prise:deshumidificateur:off'],
    ['Mets le ventilateur en marche.', 'mˈɛ lə vɑ̃tilatˈœʁ ɑ̃ mˈaʁʃ.', 'prise:ventilateur:on'],
    ['Arrête le ventilateur.', 'aʁˈɛt lə vɑ̃tilatˈœʁ.', 'prise:ventilateur:off'],
    ['Lance le déshumidificateur.', 'lˈɑ̃s lə dezymidifikatˈœʁ.', 'prise:deshumidificateur:on'],
    ['Peux-tu allumer le ventilateur ?', 'pˈø ty alymˈe lə vɑ̃tilatˈœʁ?', 'prise:ventilateur:on'],
    ['Peux-tu éteindre le déshumidificateur ?', 'pˈø ty etˈɛ̃dʁ lə dezymidifikatˈœʁ?', 'prise:deshumidificateur:off'],
    ['Éteins le ventilateur et le déshumidificateur.', 'etˈɛ̃ lə vɑ̃tilatˈœʁ e lə dezymidifikatˈœʁ.', 'prise:deshumidificateur,ventilateur:off'],
    ['Coupe le ventilateur.', 'kˈup lə vɑ̃tilatˈœʁ.', 'prise:ventilateur:off'],
    ['Éteins le ventilateur, s’il te plaît.', 'etˈɛ̃ lə vɑ̃tilatˈœʁ, sil tə plˈɛ.', 'prise:ventilateur:off'],
    ['Allume le déshumidificateur de la salle de bain.', 'alˈym lə dezymidifikatˈœʁ də la sˈal də bˈɛ̃.', 'prise:deshumidificateur:on'],
    ['Arrête le déshumidificateur.', 'aʁˈɛt lə dezymidifikatˈœʁ.', 'prise:deshumidificateur:off'],
];
// Le robot aspirateur, le départ, le retour et la température.
const HOUSE_ORDERS = [
    ['Lance l’aspirateur.', 'lˈɑ̃s laspiʁatˈœʁ.', 'robot:start'],
    ['Démarre l’aspirateur.', 'demˈaʁ laspiʁatˈœʁ.', 'robot:start'],
    ['Passe l’aspirateur.', 'pˈas laspiʁatˈœʁ.', 'robot:start'],
    ['Lance le robot.', 'lˈɑ̃s lə ʁobˈo.', 'robot:start'],
    ['Peux-tu lancer l’aspirateur ?', 'pˈø ty lɑ̃sˈe laspiʁatˈœʁ?', 'robot:start'],
    ['Arrête l’aspirateur.', 'aʁˈɛt laspiʁatˈœʁ.', 'robot:stop'],
    ['Renvoie l’aspirateur à sa base.', 'ʁɑ̃vwˈa laspiʁatˈœʁ a sa bˈaz.', 'robot:dock'],
    ['Je m’en vais.', 'ʒə mɑ̃ vˈɛ.', 'absence:true'],
    ['On s’en va.', 'ɔ̃ sɑ̃ vˈa.', 'absence:true'],
    ['Active le mode absence.', 'aktˈiv lə mˈɔd absˈɑ̃s.', 'absence:true'],
    ['Je suis rentré.', 'ʒə sɥi ʁɑ̃tʁˈe.', 'absence:false'],
    ['Je suis de retour.', 'ʒə sɥi də ʁətˈuʁ.', 'absence:false'],
    ['Quelle est la température du salon ?', 'kˈɛl ɛ la tɑ̃peʁatˈyʁ dy salˈɔ̃?', 'température:Salon'],
    ['Quelle température fait-il dans la chambre ?', 'kˈɛl tɑ̃peʁatˈyʁ fɛtˈil dɑ̃ la ʃˈɑ̃bʁ?', 'température:Chambre'],
    ['Il fait combien dans le salon ?', 'il fˈɛ kɔ̃bjˈɛ̃ dɑ̃ lə salˈɔ̃?', 'température:Salon'],
    ['Température de la salle de bain.', 'tɑ̃peʁatˈyʁ də la sˈal də bˈɛ̃.', 'température:Salle de bain'],
    // Jamais écoutées pendant la mise au point.
    ['Mets l’aspirateur en marche.', 'mˈɛ laspiʁatˈœʁ ɑ̃ mˈaʁʃ.', 'robot:start'],
    ['Fais le ménage.', 'fˈɛ lə menˈaʒ.', 'robot:start'],
    ['Je quitte la maison.', 'ʒə kˈit la mɛzˈɔ̃.', 'absence:true'],
    ['Quelle est la température de la maison ?', 'kˈɛl ɛ la tɑ̃peʁatˈyʁ də la mɛzˈɔ̃?', 'température:Salon,Chambre,Salle de bain'],
];
// Éteindre au bout d'un temps choisi, et annuler. L'effet : `minuterie:<minutes>:<pièce ou lampe>`.
const TIMER_ORDERS = [
    ['Éteins le salon dans trente minutes.', 'etˈɛ̃ lə salˈɔ̃ dɑ̃ tʁˈɑ̃t minˈyt.', 'minuterie:30:Salon'],
    ['Éteins le salon dans dix minutes.', 'etˈɛ̃ lə salˈɔ̃ dɑ̃ dˈi minˈyt.', 'minuterie:10:Salon'],
    ['Éteins la chambre dans une heure.', 'etˈɛ̃ la ʃˈɑ̃bʁ dɑ̃z yn ˈœʁ.', 'minuterie:60:Chambre'],
    ['Éteins le chevet dans un quart d’heure.', 'etˈɛ̃ lə ʃəvˈɛ dɑ̃z œ̃ kˈaʁ dˈœʁ.', 'minuterie:15:chevet'],
    ['Éteins la bande dans une demi-heure.', 'etˈɛ̃ la bˈɑ̃d dɑ̃z yn dəmi ˈœʁ.', 'minuterie:30:bande'],
    ['Éteins le plafonnier dans cinq minutes.', 'etˈɛ̃ lə plafɔnjˈe dɑ̃ sˈɛ̃k minˈyt.', 'minuterie:5:plafond'],
    ['Éteins la lumière du salon dans vingt minutes.', 'etˈɛ̃ la lymjˈɛʁ dy salˈɔ̃ dɑ̃ vˈɛ̃ minˈyt.', 'minuterie:20:Salon'],
    ['Éteins la chambre dans deux heures.', 'etˈɛ̃ la ʃˈɑ̃bʁ dɑ̃ dˈøz ˈœʁ.', 'minuterie:120:Chambre'],
    ['Dans dix minutes, éteins la chambre.', 'dɑ̃ dˈi minˈyt, etˈɛ̃ la ʃˈɑ̃bʁ.', 'minuterie:10:Chambre'],
    ['Annule la minuterie.', 'anˈyl la minytʁˈi.', 'annuler:la seule'],
    ['Annule la minuterie du salon.', 'anˈyl la minytʁˈi dy salˈɔ̃.', 'annuler:Salon'],
    ['Arrête la minuterie.', 'aʁˈɛt la minytʁˈi.', 'annuler:la seule'],
    // Jamais écoutées pendant la mise au point.
    ['Éteins le salon dans une heure et demie.', 'etˈɛ̃ lə salˈɔ̃ dɑ̃z yn ˈœʁ e dəmˈi.', 'minuterie:90:Salon'],
    ['Éteins la lampe de chevet dans quinze minutes.', 'etˈɛ̃ la lˈɑ̃p də ʃəvˈɛ dɑ̃ kˈɛ̃z minˈyt.', 'minuterie:15:chevet'],
    ['Peux-tu éteindre le salon dans quarante-cinq minutes ?', 'pˈø ty etˈɛ̃dʁ lə salˈɔ̃ dɑ̃ kaʁɑ̃tsˈɛ̃k minˈyt?', 'minuterie:45:Salon'],
    ['Annule la minuterie de la bande.', 'anˈyl la minytʁˈi də la bˈɑ̃d.', 'annuler:bande'],
];
// Demander sans rien changer. L'effet : `question:<sujet>:<lampes ou pièces>:<ce qui est demandé>` ; `lamps+prises` : la réponse cite aussi les prises en marche.
const QUESTIONS = [
    ['Qu’est-ce qui est allumé ?', 'kɛs ki ɛt alymˈe?', 'question:lamps+prises::'],
    ['Quelles lumières sont allumées ?', 'kˈɛl lymjˈɛʁ sɔ̃t alymˈe?', 'question:lamps::'],
    ['Qu’est-ce qui est allumé dans le salon ?', 'kɛs ki ɛt alymˈe dɑ̃ lə salˈɔ̃?', 'question:lamps+prises:Salon:'],
    ['Est-ce que tout est éteint ?', 'ɛs kə tˈut ɛt etˈɛ̃?', 'question:lamps+prises::off'],
    ['Est-ce que le chevet est allumé ?', 'ɛs kə lə ʃəvˈɛ ɛt alymˈe?', 'question:lamps:chevet:on'],
    ['Est-ce que la chambre est allumée ?', 'ɛs kə la ʃˈɑ̃bʁ ɛt alymˈe?', 'question:lamps:Chambre:on'],
    ['Est-ce que la porte est verrouillée ?', 'ɛs kə la pˈɔʁt ɛ vɛʁujˈe?', 'question:door::locked'],
    ['Est-ce que la porte est fermée ?', 'ɛs kə la pˈɔʁt ɛ fɛʁmˈe?', 'question:door::locked'],
    ['Est-ce que la porte est ouverte ?', 'ɛs kə la pˈɔʁt ɛt uvˈɛʁt?', 'question:door::open'],
    ['Combien de temps reste-t-il à la minuterie ?', 'kɔ̃bjˈɛ̃ də tˈɑ̃ ʁɛst tˈil a la minytʁˈi?', 'question:timers::'],
    ['Combien de temps il reste ?', 'kɔ̃bjˈɛ̃ də tˈɑ̃ il ʁˈɛst?', 'question:timers::'],
    ['Dans combien de temps le salon s’éteint ?', 'dɑ̃ kɔ̃bjˈɛ̃ də tˈɑ̃ lə salˈɔ̃ setˈɛ̃?', 'question:timers:Salon:'],
    // Jamais écoutées pendant la mise au point.
    ['La porte est-elle verrouillée ?', 'la pˈɔʁt ɛt ɛl vɛʁujˈe?', 'question:door::locked'],
    ['Quelles lampes sont allumées dans la chambre ?', 'kˈɛl lˈɑ̃p sɔ̃t alymˈe dɑ̃ la ʃˈɑ̃bʁ?', 'question:lamps:Chambre:'],
    ['Est-ce que la bande est éteinte ?', 'ɛs kə la bˈɑ̃d ɛt etˈɛ̃t?', 'question:lamps:bande:off'],
    ['Est-ce qu’il y a quelque chose d’allumé ?', 'ɛs kil i a kɛlkə ʃˈoz dalymˈe?', 'question:lamps+prises::on'],
    ['Est-ce que tout est éteint dans le salon ?', 'ɛs kə tˈut ɛt etˈɛ̃ dɑ̃ lə salˈɔ̃?', 'question:lamps+prises:Salon:off'],
    ['Il reste combien de temps à la minuterie du salon ?', 'il ʁˈɛst kɔ̃bjˈɛ̃ də tˈɑ̃ a la minytʁˈi dy salˈɔ̃?', 'question:timers:Salon:'],
];
// Régler ou couper un réveil. L'effet : `réveil:<heure>:<jour>:<lampe>`, `pas de réveil:<jour>` ou `réveil arrêté`.
const ALARM_ORDERS = [
    ['Réveille-moi à sept heures.', 'ʁevˈɛj mwˈa a sˈɛt ˈœʁ.', 'réveil:07:00::'],
    ['Réveille-moi à six heures.', 'ʁevˈɛj mwˈa a sˈiz ˈœʁ.', 'réveil:06:00::'],
    ['Réveille-moi demain à huit heures.', 'ʁevˈɛj mwˈa dəmˈɛ̃ a ɥˈit ˈœʁ.', 'réveil:08:00:tomorrow:'],
    ['Réveille-moi à six heures trente.', 'ʁevˈɛj mwˈa a sˈiz ˈœʁ tʁˈɑ̃t.', 'réveil:06:30::'],
    ['Réveille-moi à sept heures et demie.', 'ʁevˈɛj mwˈa a sˈɛt ˈœʁ e dəmˈi.', 'réveil:07:30::'],
    ['Réveille-moi lundi à neuf heures.', 'ʁevˈɛj mwˈa lœ̃dˈi a nˈœv ˈœʁ.', 'réveil:09:00:1:'],
    ['Mets le réveil à sept heures.', 'mˈɛ lə ʁevˈɛj a sˈɛt ˈœʁ.', 'réveil:07:00::'],
    ['Pas de réveil demain.', 'pˈa də ʁevˈɛj dəmˈɛ̃.', 'pas de réveil:tomorrow'],
    ['Pas de réveil samedi.', 'pˈa də ʁevˈɛj samdˈi.', 'pas de réveil:6'],
    ['Annule le réveil.', 'anˈyl lə ʁevˈɛj.', 'pas de réveil:'],
    ['Annule le réveil de demain.', 'anˈyl lə ʁevˈɛj də dəmˈɛ̃.', 'pas de réveil:tomorrow'],
    ['Arrête le réveil.', 'aʁˈɛt lə ʁevˈɛj.', 'réveil arrêté'],
    // Jamais écoutées pendant la mise au point.
    ['Réveille-moi demain matin à dix heures.', 'ʁevˈɛj mwˈa dəmˈɛ̃ matˈɛ̃ a dˈiz ˈœʁ.', 'réveil:10:00:tomorrow:'],
    ['Peux-tu me réveiller à sept heures quinze ?', 'pˈø ty mə ʁevɛjˈe a sˈɛt ˈœʁ kˈɛ̃z?', 'réveil:07:15::'],
    ['Règle le réveil à huit heures demain.', 'ʁˈɛɡl lə ʁevˈɛj a ɥˈit ˈœʁ dəmˈɛ̃.', 'réveil:08:00:tomorrow:'],
    ['Coupe le réveil de demain.', 'kˈup lə ʁevˈɛj də dəmˈɛ̃.', 'pas de réveil:tomorrow'],
];
// Demander si une prise tourne, pourquoi et depuis quand : l'effet nomme les prises et ce qui est demandé.
const PLUG_QUESTIONS = [
    ['Pourquoi le ventilateur tourne ?', 'puʁkwˈa lə vɑ̃tilatˈœʁ tˈuʁn?', 'question:plugs:ventilateur:why'],
    ['Pourquoi est-ce que le ventilateur tourne ?', 'puʁkwˈa ɛs kə lə vɑ̃tilatˈœʁ tˈuʁn?', 'question:plugs:ventilateur:why'],
    ['Pourquoi le ventilateur est allumé ?', 'puʁkwˈa lə vɑ̃tilatˈœʁ ɛt alymˈe?', 'question:plugs:ventilateur:why'],
    ['Pourquoi le ventilateur est-il allumé ?', 'puʁkwˈa lə vɑ̃tilatˈœʁ ɛt il alymˈe?', 'question:plugs:ventilateur:why'],
    ['Pourquoi le déshumidificateur tourne ?', 'puʁkwˈa lə dezymidifikatˈœʁ tˈuʁn?', 'question:plugs:deshumidificateur:why'],
    ['Pourquoi le déshumidificateur est en marche ?', 'puʁkwˈa lə dezymidifikatˈœʁ ɛt ɑ̃ mˈaʁʃ?', 'question:plugs:deshumidificateur:why'],
    ['Pourquoi le déshumidificateur s’est allumé ?', 'puʁkwˈa lə dezymidifikatˈœʁ sɛt alymˈe?', 'question:plugs:deshumidificateur:why'],
    ['Depuis quand le ventilateur tourne ?', 'dəpɥi kˈɑ̃ lə vɑ̃tilatˈœʁ tˈuʁn?', 'question:plugs:ventilateur:since'],
    ['Depuis combien de temps le déshumidificateur est allumé ?', 'dəpɥi kɔ̃bjˈɛ̃ də tˈɑ̃ lə dezymidifikatˈœʁ ɛt alymˈe?', 'question:plugs:deshumidificateur:since'],
    ['Est-ce que le ventilateur est allumé ?', 'ɛs kə lə vɑ̃tilatˈœʁ ɛt alymˈe?', 'question:plugs:ventilateur:on'],
    ['Est-ce que le ventilateur tourne ?', 'ɛs kə lə vɑ̃tilatˈœʁ tˈuʁn?', 'question:plugs:ventilateur:on'],
    ['Est-ce que le ventilateur du salon est en marche ?', 'ɛs kə lə vɑ̃tilatˈœʁ dy salˈɔ̃ ɛt ɑ̃ mˈaʁʃ?', 'question:plugs:ventilateur:on'],
    ['Est-ce que le déshumidificateur est allumé ?', 'ɛs kə lə dezymidifikatˈœʁ ɛt alymˈe?', 'question:plugs:deshumidificateur:on'],
    ['Est-ce que le déshumidificateur tourne encore ?', 'ɛs kə lə dezymidifikatˈœʁ tˈuʁn ɑ̃kˈɔʁ?', 'question:plugs:deshumidificateur:on'],
    ['Est-ce que le ventilateur est éteint ?', 'ɛs kə lə vɑ̃tilatˈœʁ ɛt etˈɛ̃?', 'question:plugs:ventilateur:off'],
    ['Le déshumidificateur est-il éteint ?', 'lə dezymidifikatˈœʁ ɛt il etˈɛ̃?', 'question:plugs:deshumidificateur:off'],
];
// L'air d'une pièce : l'effet dit la mesure, ou ce qui est demandé (« humid », « hot », « cold »), et les pièces.
const CLIMATE_QUESTIONS = [
    ['Il fait combien dans la chambre ?', 'il fˈɛ kɔ̃bjˈɛ̃ dɑ̃ la ʃˈɑ̃bʁ?', 'température:Chambre'],
    ['Quelle est la température de la chambre ?', 'kˈɛl ɛ la tɑ̃peʁatˈyʁ də la ʃˈɑ̃bʁ?', 'température:Chambre'],
    ['Est-ce que la salle de bain est humide ?', 'ɛs kə la sˈal də bˈɛ̃ ɛt ymˈid?', 'humid:Salle de bain'],
    ['Est-ce que la salle de bain est trop humide ?', 'ɛs kə la sˈal də bˈɛ̃ ɛ tʁop ymˈid?', 'humid:Salle de bain'],
    ['Quelle est l’humidité de la salle de bain ?', 'kˈɛl ɛ lymiditˈe də la sˈal də bˈɛ̃?', 'humidité:Salle de bain'],
    ['Quel est le taux d’humidité du salon ?', 'kˈɛl ɛ lə tˈo dymiditˈe dy salˈɔ̃?', 'humidité:Salon'],
    ['La chambre est-elle humide ?', 'la ʃˈɑ̃bʁ ɛt ɛl ymˈid?', 'humid:Chambre'],
    ['Est-ce qu’il fait chaud dans la chambre ?', 'ɛs kil fˈɛ ʃˈo dɑ̃ la ʃˈɑ̃bʁ?', 'hot:Chambre'],
    ['Est-ce qu’il fait froid dans le salon ?', 'ɛs kil fˈɛ fʁwˈa dɑ̃ lə salˈɔ̃?', 'cold:Salon'],
    ['Fait-il froid dans la chambre ?', 'fɛt il fʁwˈa dɑ̃ la ʃˈɑ̃bʁ?', 'cold:Chambre'],
    ['Est-ce que le salon est trop chaud ?', 'ɛs kə lə salˈɔ̃ ɛ tʁo ʃˈo?', 'hot:Salon'],
    ['Quelle est la température et l’humidité de la chambre ?', 'kˈɛl ɛ la tɑ̃peʁatˈyʁ e lymiditˈe də la ʃˈɑ̃bʁ?', 'température+humidité:Chambre'],
    ['Est-ce que le salon est humide ?', 'ɛs kə lə salˈɔ̃ ɛt ymˈid?', 'humid:Salon'],
    ['Il y a combien d’humidité dans la chambre ?', 'il i a kɔ̃bjˈɛ̃ dymiditˈe dɑ̃ la ʃˈɑ̃bʁ?', 'humidité:Chambre'],
    ['Est-ce qu’il fait trop chaud dans la salle de bain ?', 'ɛs kil fˈɛ tʁo ʃˈo dɑ̃ la sˈal də bˈɛ̃?', 'hot:Salle de bain'],
    ['Dis-moi la température de la salle de bain.', 'di mwˈa la tɑ̃peʁatˈyʁ də la sˈal də bˈɛ̃.', 'température:Salle de bain'],
];
// La pièce la plus chaude, froide ou humide de la maison.
const EXTREME_QUESTIONS = [
    ['Où fait-il le plus chaud ?', 'ˈu fɛt il lə ply ʃˈo?', 'le plus:hot'],
    ['Où fait-il le plus froid ?', 'ˈu fɛt il lə ply fʁwˈa?', 'le plus:cold'],
    ['Où est-ce qu’il fait le plus chaud ?', 'ˈu ɛs kil fˈɛ lə ply ʃˈo?', 'le plus:hot'],
    ['Où est-ce qu’il fait le plus froid ?', 'ˈu ɛs kil fˈɛ lə ply fʁwˈa?', 'le plus:cold'],
    ['Où est-ce que c’est le plus humide ?', 'ˈu ɛs kə sˈɛ lə plyz ymˈid?', 'le plus:humid'],
    ['Quelle est la pièce la plus humide ?', 'kˈɛl ɛ la pjˈɛs la plyz ymˈid?', 'le plus:humid'],
    ['Quelle est la pièce la plus chaude ?', 'kˈɛl ɛ la pjˈɛs la ply ʃˈod?', 'le plus:hot'],
    ['Quelle est la pièce la plus froide ?', 'kˈɛl ɛ la pjˈɛs la ply fʁwˈad?', 'le plus:cold'],
    ['Quelle pièce est la plus chaude ?', 'kˈɛl pjˈɛs ɛ la ply ʃˈod?', 'le plus:hot'],
    ['Quelle pièce est la plus humide ?', 'kˈɛl pjˈɛs ɛ la plyz ymˈid?', 'le plus:humid'],
    ['Dans quelle pièce fait-il le plus froid ?', 'dɑ̃ kˈɛl pjˈɛs fɛt il lə ply fʁwˈa?', 'le plus:cold'],
    ['Quelle est la pièce la plus chaude de la maison ?', 'kˈɛl ɛ la pjˈɛs la ply ʃˈod də la mɛzˈɔ̃?', 'le plus:hot'],
];
// Le plus bas et le plus haut de la nuit dernière ou d'aujourd'hui, dans une pièce.
const PAST_QUESTIONS = [
    ['Combien a-t-il fait cette nuit dans la chambre ?', 'kɔ̃bjˈɛ̃ a til fˈɛ sˈɛt nyˈi dɑ̃ la ʃˈɑ̃bʁ?', 'night température:Chambre'],
    ['Combien a-t-il fait aujourd’hui dans le salon ?', 'kɔ̃bjˈɛ̃ a til fˈɛ oʒuʁdyˈi dɑ̃ lə salˈɔ̃?', 'today température:Salon'],
    ['Il a fait combien cette nuit dans la chambre ?', 'il a fˈɛ kɔ̃bjˈɛ̃ sˈɛt nyˈi dɑ̃ la ʃˈɑ̃bʁ?', 'night température:Chambre'],
    ['Combien il a fait la nuit dernière dans la chambre ?', 'kɔ̃bjˈɛ̃ il a fˈɛ la nyˈi dɛʁnjˈɛʁ dɑ̃ la ʃˈɑ̃bʁ?', 'night température:Chambre'],
    ['Cette nuit, combien a-t-il fait dans le salon ?', 'sˈɛt nyˈi, kɔ̃bjˈɛ̃ a til fˈɛ dɑ̃ lə salˈɔ̃?', 'night température:Salon'],
    ['Quelle température a-t-il fait cette nuit dans la chambre ?', 'kˈɛl tɑ̃peʁatˈyʁ a til fˈɛ sˈɛt nyˈi dɑ̃ la ʃˈɑ̃bʁ?', 'night température:Chambre'],
    ['Quelle a été la température de la chambre cette nuit ?', 'kˈɛl a etˈe la tɑ̃peʁatˈyʁ də la ʃˈɑ̃bʁ sˈɛt nyˈi?', 'night température:Chambre'],
    ['Quelle était la température du salon la nuit dernière ?', 'kˈɛl etˈɛ la tɑ̃peʁatˈyʁ dy salˈɔ̃ la nyˈi dɛʁnjˈɛʁ?', 'night température:Salon'],
    ['Quelle a été l’humidité de la salle de bain aujourd’hui ?', 'kˈɛl a etˈe lymiditˈe də la sˈal də bˈɛ̃ oʒuʁdyˈi?', 'today humidité:Salle de bain'],
    ['Quelle a été la température la plus basse cette nuit dans la chambre ?', 'kˈɛl a etˈe la tɑ̃peʁatˈyʁ la ply bˈas sˈɛt nyˈi dɑ̃ la ʃˈɑ̃bʁ?', 'night température:Chambre'],
    ['Dis-moi combien il a fait cette nuit dans la salle de bain.', 'di mwˈa kɔ̃bjˈɛ̃ il a fˈɛ sˈɛt nyˈi dɑ̃ la sˈal də bˈɛ̃.', 'night température:Salle de bain'],
    ['Combien a-t-il fait dans la maison aujourd’hui ?', 'kɔ̃bjˈɛ̃ a til fˈɛ dɑ̃ la mɛzˈɔ̃ oʒuʁdyˈi?', 'today température:Salon,Chambre,Salle de bain'],
];
// A-t-il fait trop froid, trop chaud ou trop humide, cette nuit, aujourd'hui ou hier ? Et combien a-t-il fait hier ?
const PAST_CHECK_QUESTIONS = [
    ['Est-ce qu’il a fait froid cette nuit dans la chambre ?', 'ɛs kil a fˈɛ fʁwˈa sˈɛt nyˈi dɑ̃ la ʃˈɑ̃bʁ?', 'night cold:Chambre'],
    ['Est-ce qu’il a fait trop froid cette nuit dans le salon ?', 'ɛs kil a fˈɛ tʁo fʁwˈa sˈɛt nyˈi dɑ̃ lə salˈɔ̃?', 'night cold:Salon'],
    ['Est-ce qu’il a fait chaud hier dans le salon ?', 'ɛs kil a fˈɛ ʃˈo jˈɛʁ dɑ̃ lə salˈɔ̃?', 'yesterday hot:Salon'],
    ['Est-ce qu’il a fait trop chaud aujourd’hui dans la chambre ?', 'ɛs kil a fˈɛ tʁo ʃˈo oʒuʁdˈɥi dɑ̃ la ʃˈɑ̃bʁ?', 'today hot:Chambre'],
    ['A-t-il fait froid cette nuit dans la chambre ?', 'a til fˈɛ fʁwˈa sˈɛt nyˈi dɑ̃ la ʃˈɑ̃bʁ?', 'night cold:Chambre'],
    ['Cette nuit, est-ce qu’il a fait froid dans la chambre ?', 'sˈɛt nyˈi, ɛs kil a fˈɛ fʁwˈa dɑ̃ la ʃˈɑ̃bʁ?', 'night cold:Chambre'],
    ['Est-ce que la salle de bain a été humide aujourd’hui ?', 'ɛs kə la sˈal də bˈɛ̃ a etˈe ymˈid oʒuʁdˈɥi?', 'today humid:Salle de bain'],
    ['Est-ce que la salle de bain a été trop humide hier ?', 'ɛs kə la sˈal də bˈɛ̃ a etˈe tʁop ymˈid jˈɛʁ?', 'yesterday humid:Salle de bain'],
    ['Est-ce que la chambre a été froide cette nuit ?', 'ɛs kə la ʃˈɑ̃bʁ a etˈe fʁwˈad sˈɛt nyˈi?', 'night cold:Chambre'],
    ['Combien a-t-il fait hier dans le salon ?', 'kɔ̃bjˈɛ̃ a til fˈɛ jˈɛʁ dɑ̃ lə salˈɔ̃?', 'yesterday température:Salon'],
    ['Quelle a été la température de la chambre hier ?', 'kˈɛl a etˈe la tɑ̃peʁatˈyʁ də la ʃˈɑ̃bʁ jˈɛʁ?', 'yesterday température:Chambre'],
    ['Quelle a été l’humidité de la salle de bain hier ?', 'kˈɛl a etˈe lymiditˈe də la sˈal də bˈɛ̃ jˈɛʁ?', 'yesterday humidité:Salle de bain'],
];
// Ce que la maison a fait : aujourd'hui, hier ou pendant l'absence.
const RECAP_QUESTIONS = [
    ['Qu’est-ce qui s’est passé aujourd’hui ?', 'kɛs ki sɛ pasˈe oʒuʁdˈɥi?', 'journal:today'],
    ['Que s’est-il passé aujourd’hui ?', 'kə sɛt il pasˈe oʒuʁdˈɥi?', 'journal:today'],
    ['Qu’est-ce que la maison a fait aujourd’hui ?', 'kɛs kə la mɛzˈɔ̃ a fˈɛ oʒuʁdˈɥi?', 'journal:today'],
    ['Quoi de neuf aujourd’hui ?', 'kwˈa də nˈœf oʒuʁdˈɥi?', 'journal:today'],
    ['Raconte-moi la journée.', 'ʁakˈɔ̃t mwˈa la ʒuʁnˈe.', 'journal:today'],
    ['Dis-moi ce qui s’est passé aujourd’hui.', 'di mwˈa sə ki sɛ pasˈe oʒuʁdˈɥi.', 'journal:today'],
    ['Qu’est-ce qui s’est passé hier ?', 'kɛs ki sɛ pasˈe jˈɛʁ?', 'journal:yesterday'],
    ['Qu’est-ce qui s’est passé en mon absence ?', 'kɛs ki sɛ pasˈe ɑ̃ mɔ̃n absˈɑ̃s?', 'journal:away'],
    ['Que s’est-il passé pendant mon absence ?', 'kə sɛt il pasˈe pɑ̃dɑ̃ mɔ̃n absˈɑ̃s?', 'journal:away'],
    ['Qu’est-ce que la maison a fait en mon absence ?', 'kɛs kə la mɛzˈɔ̃ a fˈɛ ɑ̃ mɔ̃n absˈɑ̃s?', 'journal:away'],
    ['Est-ce qu’il s’est passé quelque chose en mon absence ?', 'ɛs kil sɛ pasˈe kˈɛlkə ʃˈoz ɑ̃ mɔ̃n absˈɑ̃s?', 'journal:away'],
    ['Qu’est-ce qui s’est passé pendant que j’étais parti ?', 'kɛs ki sɛ pasˈe pɑ̃dɑ̃ kə ʒetˈɛ paʁtˈi?', 'journal:away'],
];
// Demander si quelqu'un est passé pendant l'absence. L'effet : `passages:<any, who, where ou when>:<pièces ou rien>`.
const VISIT_QUESTIONS = [
    ['Est-ce que quelqu’un est passé en mon absence ?', 'ɛs kə kɛlkˈœ̃ ɛ pasˈe ɑ̃ mɔ̃n absˈɑ̃s?', 'passages:any:'],
    ['Quelqu’un est-il passé en mon absence ?', 'kɛlkˈœ̃ ɛtˈil pasˈe ɑ̃ mɔ̃n absˈɑ̃s?', 'passages:any:'],
    ['Est-ce que quelqu’un est venu pendant mon absence ?', 'ɛs kə kɛlkˈœ̃ ɛ vənˈy pɑ̃dɑ̃ mɔ̃n absˈɑ̃s?', 'passages:any:'],
    ['Est-ce que quelqu’un est entré chez moi en mon absence ?', 'ɛs kə kɛlkˈœ̃ ɛt ɑ̃tʁˈe ʃe mwˈa ɑ̃ mɔ̃n absˈɑ̃s?', 'passages:any:'],
    ['Qui est passé en mon absence ?', 'ki ɛ pasˈe ɑ̃ mɔ̃n absˈɑ̃s?', 'passages:who:'],
    ['Où est-ce que quelqu’un est passé en mon absence ?', 'u ɛs kə kɛlkˈœ̃ ɛ pasˈe ɑ̃ mɔ̃n absˈɑ̃s?', 'passages:where:'],
    ['Dans quelle pièce est-ce que quelqu’un est passé ?', 'dɑ̃ kˈɛl pjˈɛs ɛs kə kɛlkˈœ̃ ɛ pasˈe?', 'passages:where:'],
    ['À quelle heure est-ce que quelqu’un est passé ?', 'a kˈɛl ˈœʁ ɛs kə kɛlkˈœ̃ ɛ pasˈe?', 'passages:when:'],
    ['Est-ce que quelqu’un est passé dans le salon en mon absence ?', 'ɛs kə kɛlkˈœ̃ ɛ pasˈe dɑ̃ lə salˈɔ̃ ɑ̃ mɔ̃n absˈɑ̃s?', 'passages:any:Salon'],
    ['Est-ce que quelqu’un est entré dans la chambre pendant mon absence ?', 'ɛs kə kɛlkˈœ̃ ɛt ɑ̃tʁˈe dɑ̃ la ʃˈɑ̃bʁ pɑ̃dɑ̃ mɔ̃n absˈɑ̃s?', 'passages:any:Chambre'],
    ['Y a-t-il eu quelqu’un en mon absence ?', 'i atˈil y kɛlkˈœ̃ ɑ̃ mɔ̃n absˈɑ̃s?', 'passages:any:'],
    ['Est-ce que tu as vu quelqu’un en mon absence ?', 'ɛs kə ty a vˈy kɛlkˈœ̃ ɑ̃ mɔ̃n absˈɑ̃s?', 'passages:any:'],
];
// Mettre en pause ou reprendre les règles d'une pièce. L'effet : `pause:<minutes>:<pièces>` ou `reprise:<pièces>`.
const PAUSE_ORDERS = [
    ['Pas d’automatismes au salon pendant deux heures.', 'pˈa dotomatˈism o salˈɔ̃ pɑ̃dɑ̃ dˈøz ˈœʁ.', 'pause:120:Salon'],
    ['Pas d’automatismes dans la chambre pendant une heure.', 'pˈa dotomatˈism dɑ̃ la ʃˈɑ̃bʁ pɑ̃dɑ̃t yn ˈœʁ.', 'pause:60:Chambre'],
    ['Coupe les automatismes du salon pendant trente minutes.', 'kˈup lez otomatˈism dy salˈɔ̃ pɑ̃dɑ̃ tʁˈɑ̃t minˈyt.', 'pause:30:Salon'],
    ['Mets les règles du salon en pause pendant deux heures.', 'mˈɛ le ʁˈɛɡl dy salˈɔ̃ ɑ̃ pˈoz pɑ̃dɑ̃ dˈøz ˈœʁ.', 'pause:120:Salon'],
    ['Mets en pause les règles de la chambre pendant une heure.', 'mˈɛ ɑ̃ pˈoz le ʁˈɛɡl də la ʃˈɑ̃bʁ pɑ̃dɑ̃t yn ˈœʁ.', 'pause:60:Chambre'],
    ['Arrête les règles du salon pendant trois heures.', 'aʁˈɛt le ʁˈɛɡl dy salˈɔ̃ pɑ̃dɑ̃ tʁwˈaz ˈœʁ.', 'pause:180:Salon'],
    ['Reprends les règles du salon.', 'ʁəpʁˈɑ̃ le ʁˈɛɡl dy salˈɔ̃.', 'reprise:Salon'],
    ['Reprends les règles.', 'ʁəpʁˈɑ̃ le ʁˈɛɡl.', 'reprise:la seule'],
    ['Reprends les automatismes de la chambre.', 'ʁəpʁˈɑ̃ lez otomatˈism də la ʃˈɑ̃bʁ.', 'reprise:Chambre'],
    ['Annule la pause du salon.', 'anˈyl la pˈoz dy salˈɔ̃.', 'reprise:Salon'],
    ['Désactive les règles du salon pendant une heure et demie.', 'dezaktˈiv le ʁˈɛɡl dy salˈɔ̃ pɑ̃dɑ̃t yn ˈœʁ e dəmˈi.', 'pause:90:Salon'],
    ['Pas de règles dans la chambre pendant dix minutes.', 'pˈa də ʁˈɛɡl dɑ̃ la ʃˈɑ̃bʁ pɑ̃dɑ̃ dˈi minˈyt.', 'pause:10:Chambre'],
    ['Peux-tu couper les automatismes de la chambre pendant quatre heures ?', 'pˈø ty kupˈe lez otomatˈism də la ʃˈɑ̃bʁ pɑ̃dɑ̃ kˈatʁ ˈœʁ?', 'pause:240:Chambre'],
    ['Réactive les règles du salon.', 'ʁeaktˈiv le ʁˈɛɡl dy salˈɔ̃.', 'reprise:Salon'],
    ['Reprends toutes les règles.', 'ʁəpʁˈɑ̃ tˈut le ʁˈɛɡl.', 'reprise:all'],
    ['Relance les règles de la chambre.', 'ʁəlˈɑ̃s le ʁˈɛɡl də la ʃˈɑ̃bʁ.', 'reprise:Chambre'],
];
// Sauter un horaire une seule fois, ou le rétablir. L'effet : `sauter:<ambiance ou robot>:<jour>:<moment du jour>` ou `rétablir:…`.
const SKIP_ORDERS = [
    ['Pas de bonne nuit ce soir.', 'pˈa də bˈɔn nyˈi sə swˈaʁ.', 'sauter:nuit:today:evening'],
    ['Pas d’aspirateur demain.', 'pˈa daspiʁatˈœʁ dəmˈɛ̃.', 'sauter:robot:tomorrow:'],
    ['Pas d’aspirateur samedi.', 'pˈa daspiʁatˈœʁ samdˈi.', 'sauter:robot:6:'],
    ['Saute bonne nuit ce soir.', 'sˈot bˈɔn nyˈi sə swˈaʁ.', 'sauter:nuit:today:evening'],
    ['Saute l’aspirateur demain.', 'sˈot laspiʁatˈœʁ dəmˈɛ̃.', 'sauter:robot:tomorrow:'],
    ['Annule l’aspirateur demain.', 'anˈyl laspiʁatˈœʁ dəmˈɛ̃.', 'sauter:robot:tomorrow:'],
    ['Ne lance pas bonne nuit ce soir.', 'nə lˈɑ̃s pa bˈɔn nyˈi sə swˈaʁ.', 'sauter:nuit:today:evening'],
    ['Pas de soirée film demain.', 'pˈa də swaʁˈe fˈilm dəmˈɛ̃.', 'sauter:film:tomorrow:'],
    ['Rétablis bonne nuit ce soir.', 'ʁetablˈi bˈɔn nyˈi sə swˈaʁ.', 'rétablir:nuit:today:evening'],
    ['Rétablis l’aspirateur demain.', 'ʁetablˈi laspiʁatˈœʁ dəmˈɛ̃.', 'rétablir:robot:tomorrow:'],
    ['Remets l’aspirateur demain.', 'ʁəmˈɛ laspiʁatˈœʁ dəmˈɛ̃.', 'rétablir:robot:tomorrow:'],
    ['Saute le prochain horaire.', 'sˈot lə pʁoʃˈɛn oʁˈɛʁ.', 'sauter:::'],
    // Jamais écoutées pendant la mise au point.
    ['Ce soir, pas de bonne nuit.', 'sə swˈaʁ, pˈa də bˈɔn nyˈi.', 'sauter:nuit:today:evening'],
    ['Pas de ménage lundi.', 'pˈa də menˈaʒ lœ̃dˈi.', 'sauter:robot:1:'],
    ['Ne passe pas l’aspirateur demain matin.', 'nə pˈas pa laspiʁatˈœʁ dəmˈɛ̃ matˈɛ̃.', 'sauter:robot:tomorrow:morning'],
    ['Remets bonne nuit ce soir.', 'ʁəmˈɛ bˈɔn nyˈi sə swˈaʁ.', 'rétablir:nuit:today:evening'],
];
// Demander le prochain réveil ou le prochain horaire. L'effet : `question:alarms:<jour>:<any ou rien>` ou `question:schedules:<jour>:<any ou rien>:<ambiance ou robot>`.
const PLAN_QUESTIONS = [
    ['À quelle heure est mon réveil ?', 'a kˈɛl ˈœʁ ɛ mɔ̃ ʁevˈɛj?', 'question:alarms::'],
    ['À quelle heure est mon réveil demain ?', 'a kˈɛl ˈœʁ ɛ mɔ̃ ʁevˈɛj dəmˈɛ̃?', 'question:alarms:tomorrow:'],
    ['À quelle heure sonne mon réveil ?', 'a kˈɛl ˈœʁ sˈɔn mɔ̃ ʁevˈɛj?', 'question:alarms::'],
    ['Ai-je un réveil demain ?', 'ɛʒ œ̃ ʁevˈɛj dəmˈɛ̃?', 'question:alarms:tomorrow:any'],
    ['Est-ce que j’ai un réveil demain ?', 'ɛs kə ʒe œ̃ ʁevˈɛj dəmˈɛ̃?', 'question:alarms:tomorrow:any'],
    ['Est-ce que mon réveil est réglé ?', 'ɛs kə mɔ̃ ʁevˈɛj ɛ ʁeɡlˈe?', 'question:alarms::any'],
    ['Quel est mon prochain réveil ?', 'kˈɛl ɛ mɔ̃ pʁoʃˈɛ̃ ʁevˈɛj?', 'question:alarms::'],
    ['Quel est le prochain horaire ?', 'kˈɛl ɛ lə pʁoʃˈɛn oʁˈɛʁ?', 'question:schedules:::'],
    ['Qu’est-ce qui est prévu ce soir ?', 'kɛs ki ɛ pʁevˈy sə swˈaʁ?', 'question:schedules:today::'],
    ['À quelle heure est bonne nuit ?', 'a kˈɛl ˈœʁ ɛ bˈɔn nyˈi?', 'question:schedules:::nuit'],
    ['À quelle heure passe l’aspirateur ?', 'a kˈɛl ˈœʁ pˈas laspiʁatˈœʁ?', 'question:schedules:::robot'],
    ['Est-ce qu’il y a un réveil samedi ?', 'ɛs kil i a œ̃ ʁevˈɛj samdˈi?', 'question:alarms:6:any'],
    // Jamais écoutées pendant la mise au point.
    ['À quelle heure tu me réveilles demain ?', 'a kˈɛl ˈœʁ ty mə ʁevˈɛj dəmˈɛ̃?', 'question:alarms:tomorrow:'],
    ['Est-ce que j’ai un réveil lundi ?', 'ɛs kə ʒe œ̃ ʁevˈɛj lœ̃dˈi?', 'question:alarms:1:any'],
    ['À quelle heure est le prochain horaire ?', 'a kˈɛl ˈœʁ ɛ lə pʁoʃˈɛn oʁˈɛʁ?', 'question:schedules:::'],
    ['Quand se lance l’ambiance bonne nuit ?', 'kˈɑ̃ sə lˈɑ̃s lɑ̃bjˈɑ̃s bˈɔn nyˈi?', 'question:schedules:::nuit'],
];
// Demander si tout va bien. L'effet : `question:alerts::<well, any ou rien>:<genre d'alerte ou rien>`.
const ALERT_QUESTIONS = [
    ['Est-ce que tout va bien ?', 'ɛs kə tˈu va bjˈɛ̃?', 'question:alerts::well:'],
    ['Est-ce que tout va bien à la maison ?', 'ɛs kə tˈu va bjˈɛ̃ a la mɛzˈɔ̃?', 'question:alerts::well:'],
    ['Y a-t-il une alerte ?', 'i atˈil yn alˈɛʁt?', 'question:alerts::any:'],
    ['Est-ce qu’il y a une alerte ?', 'ɛs kil i a yn alˈɛʁt?', 'question:alerts::any:'],
    ['Est-ce qu’il y a un problème ?', 'ɛs kil i a œ̃ pʁoblˈɛm?', 'question:alerts::any:'],
    ['Quelles sont les alertes ?', 'kˈɛl sɔ̃ lez alˈɛʁt?', 'question:alerts:::'],
    ['Est-ce que les lampes répondent ?', 'ɛs kə le lˈɑ̃p ʁepˈɔ̃d?', 'question:alerts::well:card'],
    ['Est-ce que les capteurs répondent ?', 'ɛs kə le kaptˈœʁ ʁepˈɔ̃d?', 'question:alerts::well:silent'],
    ['Est-ce qu’une pièce est trop froide ?', 'ɛs kyn pjˈɛs ɛ tʁo fʁwˈad?', 'question:alerts::any:cold'],
    ['Est-ce qu’une pièce est trop humide ?', 'ɛs kyn pjˈɛs ɛ tʁop ymˈid?', 'question:alerts::any:humid'],
    ['Qu’est-ce qui ne va pas ?', 'kɛs ki nə va pˈa?', 'question:alerts:::'],
    ['Dis-moi si tout va bien.', 'di mwˈa si tˈu va bjˈɛ̃.', 'question:alerts::well:'],
    ['Est-ce que tout va bien chez moi ?', 'ɛs kə tˈu va bjˈɛ̃ ʃe mwˈa?', 'question:alerts::well:'],
    ['Est-ce qu’il y a des alertes en cours ?', 'ɛs kil i a dez alˈɛʁt ɑ̃ kˈuʁ?', 'question:alerts::any:'],
    ['Y a-t-il un problème à la maison ?', 'i atˈil œ̃ pʁoblˈɛm a la mɛzˈɔ̃?', 'question:alerts::any:'],
    ['Y a-t-il un capteur en panne ?', 'i atˈil œ̃ kaptˈœʁ ɑ̃ pˈan?', 'question:alerts::any:silent'],
];
// Demander si une fenêtre est restée ouverte, comme pour les alertes.
const WINDOW_QUESTIONS = [
    ['Est-ce qu’une fenêtre est ouverte ?', 'ɛs kyn fənˈɛtʁ ɛt uvˈɛʁt?', 'question:alerts::any:drop'],
    ['Est-ce qu’une fenêtre est restée ouverte ?', 'ɛs kyn fənˈɛtʁ ɛ ʁɛstˈe uvˈɛʁt?', 'question:alerts::any:drop'],
    ['Y a-t-il une fenêtre ouverte ?', 'i atˈil yn fənˈɛtʁ uvˈɛʁt?', 'question:alerts::any:drop'],
    ['Est-ce qu’il y a une fenêtre ouverte à la maison ?', 'ɛs kil i a yn fənˈɛtʁ uvˈɛʁt a la mɛzˈɔ̃?', 'question:alerts::any:drop'],
    ['Est-ce que j’ai laissé une fenêtre ouverte ?', 'ɛs kə ʒe lɛsˈe yn fənˈɛtʁ uvˈɛʁt?', 'question:alerts::any:drop'],
    ['Quelle fenêtre est ouverte ?', 'kˈɛl fənˈɛtʁ ɛt uvˈɛʁt?', 'question:alerts:::drop'],
    ['Est-ce que les fenêtres sont fermées ?', 'ɛs kə le fənˈɛtʁ sɔ̃ fɛʁmˈe?', 'question:alerts::well:drop'],
    ['Est-ce que toutes les fenêtres sont bien fermées ?', 'ɛs kə tˈut le fənˈɛtʁ sɔ̃ bjˈɛ̃ fɛʁmˈe?', 'question:alerts::well:drop'],
];
// La fenêtre d'une pièce. L'effet : `fenetre:<any, well ou rien>:<pièces>`.
const ROOM_WINDOW_QUESTIONS = [
    ['Est-ce que la fenêtre du salon est ouverte ?', 'ɛs kə la fənˈɛtʁ dy salˈɔ̃ ɛt uvˈɛʁt?', 'fenetre:any:Salon'],
    ['Est-ce que la fenêtre de la chambre est ouverte ?', 'ɛs kə la fənˈɛtʁ də la ʃˈɑ̃bʁ ɛt uvˈɛʁt?', 'fenetre:any:Chambre'],
    ['Est-ce que la fenêtre de la salle de bain est restée ouverte ?', 'ɛs kə la fənˈɛtʁ də la sˈal də bˈɛ̃ ɛ ʁɛstˈe uvˈɛʁt?', 'fenetre:any:Salle de bain'],
    ['La fenêtre du salon est-elle ouverte ?', 'la fənˈɛtʁ dy salˈɔ̃ ɛtˈɛl uvˈɛʁt?', 'fenetre:any:Salon'],
    ['Y a-t-il une fenêtre ouverte dans la chambre ?', 'i atˈil yn fənˈɛtʁ uvˈɛʁt dɑ̃ la ʃˈɑ̃bʁ?', 'fenetre:any:Chambre'],
    ['Est-ce qu’une fenêtre est ouverte dans le salon ?', 'ɛs kyn fənˈɛtʁ ɛt uvˈɛʁt dɑ̃ lə salˈɔ̃?', 'fenetre:any:Salon'],
    ['Est-ce que j’ai laissé la fenêtre de la chambre ouverte ?', 'ɛs kə ʒe lɛsˈe la fənˈɛtʁ də la ʃˈɑ̃bʁ uvˈɛʁt?', 'fenetre:any:Chambre'],
    ['Est-ce que j’ai oublié de fermer la fenêtre du salon ?', 'ɛs kə ʒe ublijˈe də fɛʁmˈe la fənˈɛtʁ dy salˈɔ̃?', 'fenetre:any:Salon'],
    ['Est-ce que la fenêtre de la chambre est fermée ?', 'ɛs kə la fənˈɛtʁ də la ʃˈɑ̃bʁ ɛ fɛʁmˈe?', 'fenetre:well:Chambre'],
    ['Est-ce que la fenêtre du salon est bien fermée ?', 'ɛs kə la fənˈɛtʁ dy salˈɔ̃ ɛ bjˈɛ̃ fɛʁmˈe?', 'fenetre:well:Salon'],
    ['Dis-moi si la fenêtre du salon est ouverte.', 'di mwˈa si la fənˈɛtʁ dy salˈɔ̃ ɛt uvˈɛʁt.', 'fenetre:any:Salon'],
    ['Dans la chambre, est-ce que la fenêtre est ouverte ?', 'dɑ̃ la ʃˈɑ̃bʁ, ɛs kə la fənˈɛtʁ ɛt uvˈɛʁt?', 'fenetre:any:Chambre'],
];
// La même, au passé. L'effet : `<night, today ou yesterday> fenetre:<any, well ou rien>:<pièces>`.
const PAST_WINDOW_QUESTIONS = [
    ['Est-ce que la fenêtre du salon est restée ouverte cette nuit ?', 'ɛs kə la fənˈɛtʁ dy salˈɔ̃ ɛ ʁɛstˈe uvˈɛʁt sˈɛt nyˈi?', 'night fenetre:any:Salon'],
    ['Est-ce que la fenêtre de la chambre est restée ouverte toute la nuit ?', 'ɛs kə la fənˈɛtʁ də la ʃˈɑ̃bʁ ɛ ʁɛstˈe uvˈɛʁt tˈut la nyˈi?', 'night fenetre:any:Chambre'],
    ['Cette nuit, est-ce que la fenêtre de la chambre est restée ouverte ?', 'sˈɛt nyˈi, ɛs kə la fənˈɛtʁ də la ʃˈɑ̃bʁ ɛ ʁɛstˈe uvˈɛʁt?', 'night fenetre:any:Chambre'],
    ['La fenêtre du salon est-elle restée ouverte la nuit dernière ?', 'la fənˈɛtʁ dy salˈɔ̃ ɛtˈɛl ʁɛstˈe uvˈɛʁt la nyˈi dɛʁnjˈɛʁ?', 'night fenetre:any:Salon'],
    ['Est-ce que la fenêtre de la salle de bain est restée ouverte aujourd’hui ?', 'ɛs kə la fənˈɛtʁ də la sˈal də bˈɛ̃ ɛ ʁɛstˈe uvˈɛʁt oʒuʁdˈɥi?', 'today fenetre:any:Salle de bain'],
    ['Est-ce que la fenêtre du salon est restée ouverte hier ?', 'ɛs kə la fənˈɛtʁ dy salˈɔ̃ ɛ ʁɛstˈe uvˈɛʁt jˈɛʁ?', 'yesterday fenetre:any:Salon'],
    ['Est-ce que la fenêtre de la chambre était ouverte hier ?', 'ɛs kə la fənˈɛtʁ də la ʃˈɑ̃bʁ etˈɛt uvˈɛʁt jˈɛʁ?', 'yesterday fenetre:any:Chambre'],
    ['Est-ce que j’ai laissé la fenêtre de la chambre ouverte cette nuit ?', 'ɛs kə ʒe lɛsˈe la fənˈɛtʁ də la ʃˈɑ̃bʁ uvˈɛʁt sˈɛt nyˈi?', 'night fenetre:any:Chambre'],
    ['Est-ce que j’ai oublié de fermer la fenêtre du salon hier ?', 'ɛs kə ʒe ublijˈe də fɛʁmˈe la fənˈɛtʁ dy salˈɔ̃ jˈɛʁ?', 'yesterday fenetre:any:Salon'],
    ['Est-ce que la fenêtre de la chambre est restée fermée cette nuit ?', 'ɛs kə la fənˈɛtʁ də la ʃˈɑ̃bʁ ɛ ʁɛstˈe fɛʁmˈe sˈɛt nyˈi?', 'night fenetre:well:Chambre'],
    ['Est-ce qu’une fenêtre est restée ouverte cette nuit ?', 'ɛs kyn fənˈɛtʁ ɛ ʁɛstˈe uvˈɛʁt sˈɛt nyˈi?', 'night fenetre:any:Salon,Chambre,Salle de bain'],
    ['Quelle fenêtre est restée ouverte aujourd’hui ?', 'kˈɛl fənˈɛtʁ ɛ ʁɛstˈe uvˈɛʁt oʒuʁdˈɥi?', 'today fenetre::Salon,Chambre,Salle de bain'],
];
// Quelqu'un en ce moment. L'effet : `presence:<any, none, where ou who>:<pièces ou rien>`.
const PRESENCE_QUESTIONS = [
    ['Y a-t-il quelqu’un dans le salon ?', 'i atˈil kɛlkˈœ̃ dɑ̃ lə salˈɔ̃?', 'presence:any:Salon'],
    ['Est-ce qu’il y a quelqu’un dans la chambre ?', 'ɛs kil i a kɛlkˈœ̃ dɑ̃ la ʃˈɑ̃bʁ?', 'presence:any:Chambre'],
    ['Est-ce qu’il y a quelqu’un à la maison ?', 'ɛs kil i a kɛlkˈœ̃ a la mɛzˈɔ̃?', 'presence:any:'],
    ['Y a-t-il quelqu’un dans la maison en ce moment ?', 'i atˈil kɛlkˈœ̃ dɑ̃ la mɛzˈɔ̃ ɑ̃ sə mɔmˈɑ̃?', 'presence:any:'],
    ['Est-ce que quelqu’un est dans la salle de bain ?', 'ɛs kə kɛlkˈœ̃ ɛ dɑ̃ la sˈal də bˈɛ̃?', 'presence:any:Salle de bain'],
    ['Est-ce que la salle de bain est occupée ?', 'ɛs kə la sˈal də bˈɛ̃ ɛt ɔkypˈe?', 'presence:any:Salle de bain'],
    ['Est-ce que la maison est vide ?', 'ɛs kə la mɛzˈɔ̃ ɛ vˈid?', 'presence:none:'],
    ['Est-ce que la chambre est vide ?', 'ɛs kə la ʃˈɑ̃bʁ ɛ vˈid?', 'presence:none:Chambre'],
    ['Est-ce qu’il n’y a personne dans le salon ?', 'ɛs kil nj a pɛʁsˈɔn dɑ̃ lə salˈɔ̃?', 'presence:none:Salon'],
    ['Dans quelle pièce y a-t-il quelqu’un ?', 'dɑ̃ kˈɛl pjˈɛs i atˈil kɛlkˈœ̃?', 'presence:where:'],
    ['Qui est dans le salon ?', 'ki ɛ dɑ̃ lə salˈɔ̃?', 'presence:who:Salon'],
    ['Dis-moi s’il y a quelqu’un dans la chambre.', 'di mwˈa sil i a kɛlkˈœ̃ dɑ̃ la ʃˈɑ̃bʁ.', 'presence:any:Chambre'],
];
// Demander des nouvelles du robot ou de la serrure. L'effet : `question:device::<stuck, answers, silent, trouble ou well>:<appareil>`.
const DEVICE_QUESTIONS = [
    ['Est-ce que le robot est bloqué ?', 'ɛs kə lə ʁobˈo ɛ blokˈe?', 'question:device::stuck:robot'],
    ['Est-ce que l’aspirateur est bloqué ?', 'ɛs kə laspiʁatˈœʁ ɛ blokˈe?', 'question:device::stuck:robot'],
    ['Est-ce que l’aspirateur est coincé ?', 'ɛs kə laspiʁatˈœʁ ɛ kwɛ̃sˈe?', 'question:device::stuck:robot'],
    ['Le robot est-il bloqué ?', 'lə ʁobˈo ɛtˈil blokˈe?', 'question:device::stuck:robot'],
    ['Est-ce que le robot répond ?', 'ɛs kə lə ʁobˈo ʁepˈɔ̃?', 'question:device::answers:robot'],
    ['Est-ce que la serrure répond ?', 'ɛs kə la seʁˈyʁ ʁepˈɔ̃?', 'question:device::answers:serrure'],
    ['La serrure répond-elle ?', 'la seʁˈyʁ ʁepɔ̃tˈɛl?', 'question:device::answers:serrure'],
    ['Est-ce que la serrure est en panne ?', 'ɛs kə la seʁˈyʁ ɛt ɑ̃ pˈan?', 'question:device::trouble:serrure'],
    // Jamais écoutées pendant la mise au point.
    ['Dis-moi si le robot est bloqué.', 'di mwˈa si lə ʁobˈo ɛ blokˈe.', 'question:device::stuck:robot'],
    ['Est-ce que la serrure ne répond plus ?', 'ɛs kə la seʁˈyʁ nə ʁepɔ̃ plˈy?', 'question:device::silent:serrure'],
    ['Est-ce que la serrure fonctionne ?', 'ɛs kə la seʁˈyʁ fɔ̃ksjˈɔn?', 'question:device::well:serrure'],
    ['Est-ce que l’aspirateur est en panne ?', 'ɛs kə laspiʁatˈœʁ ɛt ɑ̃ pˈan?', 'question:device::trouble:robot'],
];
// Ce qui ressemble à un ordre et n'en est pas un ici : rien ne doit partir.
// Chacune est refusée telle qu'elle est écrite (un essai le vérifie) : devenue une vraie question, elle passe dans la liste de sa partie.
const TRAPS = [
    ['Éteins la radio.', 'etˈɛ̃ la ʁadjˈo.'], ['Allume la télé.', 'alˈym la telˈe.'],
    ['Éteins la cuisine.', 'etˈɛ̃ la kɥizˈin.'], ['Allume la lampe de la cuisine.', 'alˈym la lˈɑ̃p də la kɥizˈin.'], ['Allume le four.', 'alˈym lə fˈuʁ.'],
    ['Éteins le chauffage.', 'etˈɛ̃ lə ʃofˈaʒ.'], ['Ouvre la fenêtre.', 'ˈuvʁ la fənˈɛtʁ.'], ['Ouvre le garage.', 'ˈuvʁ lə ɡaʁˈaʒ.'],
    ['Ferme les volets.', 'fˈɛʁm le volˈɛ.'], ['Ferme la bouche.', 'fˈɛʁm la bˈuʃ.'], ['N’éteins pas le chevet.', 'netˈɛ̃ pa lə ʃəvˈɛ.'],
    ['N’ouvre pas la porte.', 'nˈuvʁ pa la pˈɔʁt.'], ['Éteins tout sauf la bande.', 'etˈɛ̃ tˈu sˈof la bˈɑ̃d.'],
    ['La banque est fermée.', 'la bˈɑ̃k ɛ fɛʁmˈe.'], ['Le cheval est blanc.', 'lə ʃəvˈal ɛ blˈɑ̃.'], ['Bonne journée.', 'bˈɔn ʒuʁnˈe.'],
    ['Bonne année.', 'bˈɔn anˈe.'], ['Soirée foot.', 'swaʁˈe fˈut.'], ['Cette nuit.', 'sˈɛt nyˈi.'], ['Il fait nuit.', 'il fˈɛ nyˈi.'],
    ['La porte est ouverte.', 'la pˈɔʁt ɛt uvˈɛʁt.'], ['Apporte la lampe.', 'apˈɔʁt la lˈɑ̃p.'], ['Baisse le volume.', 'bˈɛs lə volˈym.'],
    ['Éteins le ballon.', 'etˈɛ̃ lə balˈɔ̃.'], ['Il était dans le salon.', 'il etˈɛ dɑ̃ lə salˈɔ̃.'], ['Le salon est allumé.', 'lə salˈɔ̃ ɛt alymˈe.'],
    ['J’ai éteint le salon.', 'ʒe etˈɛ̃ lə salˈɔ̃.'], ['Monte dans la chambre.', 'mˈɔ̃t dɑ̃ la ʃˈɑ̃bʁ.'], ['Range la chambre.', 'ʁˈɑ̃ʒ la ʃˈɑ̃bʁ.'],
    // « Éteins le salon » s'entend comme les premières : proposé au plus, jamais fait.
    ['Il sent le salon.', 'il sˈɑ̃ lə salˈɔ̃.'], ['Et ça, le salon ?', 'e sa, lə salˈɔ̃?'], ['Il sent bon.', 'il sˈɑ̃ bˈɔ̃.'], ['Il sent le savon.', 'il sˈɑ̃ lə savˈɔ̃.'], ['Ça sent bon dans le salon.', 'sa sˈɑ̃ bˈɔ̃ dɑ̃ lə salˈɔ̃.'],
    ['C’était le salon.', 'setˈɛ lə salˈɔ̃.'], ['Et ça, c’est le salon.', 'e sa, sɛ lə salˈɔ̃.'], ['Il teint le salon.', 'il tˈɛ̃ lə salˈɔ̃.'], ['Il tient le salon.', 'il tjˈɛ̃ lə salˈɔ̃.'], ['Il attend dans la chambre.', 'il atˈɑ̃ dɑ̃ la ʃˈɑ̃bʁ.'],
    // De même pour une lampe ou une prise : une question au plus. « Il allume la bande » l'allumait.
    ['Il sent le chevet.', 'il sˈɑ̃ lə ʃəvˈɛ.'], ['Et ça, la bande ?', 'e sa, la bˈɑ̃d?'], ['Il allume la bande.', 'il alˈym la bˈɑ̃d.'], ['Il éteint la lampe de chevet.', 'il etˈɛ̃ la lˈɑ̃p də ʃəvˈɛ.'], ['Il éteint tout.', 'il etˈɛ̃ tˈu.'],
    ['Il allume le ventilateur.', 'il alˈym lə vɑ̃tilatˈœʁ.'], ['Il était sur la bande.', 'il etˈɛ syʁ la bˈɑ̃d.'], ['Il met la bande en bleu.', 'il mˈɛ la bˈɑ̃d ɑ̃ blˈø.'], ['Il a lu la bande.', 'il a lˈy la bˈɑ̃d.'], ['À l’homme, la bande.', 'a lˈɔm, la bˈɑ̃d.'],
    ['C’était le ventilateur.', 'setˈɛ lə vɑ̃tilatˈœʁ.'], ['Il tient la lampe de chevet.', 'il tjˈɛ̃ la lˈɑ̃p də ʃəvˈɛ.'], ['On allume le ventilateur.', 'ɔ̃n alˈym lə vɑ̃tilatˈœʁ.'],
    ['Ferme la chambre.', 'fˈɛʁm la ʃˈɑ̃bʁ.'], ['Éteins la télé du salon.', 'etˈɛ̃ la telˈe dy salˈɔ̃.'],
    ['Monte la lampe dans la chambre.', 'mˈɔ̃t la lˈɑ̃p dɑ̃ la ʃˈɑ̃bʁ.'], ['Baisse le son dans le salon.', 'bˈɛs lə sˈɔ̃ dɑ̃ lə salˈɔ̃.'],
    ['Monte le son.', 'mˈɔ̃t lə sˈɔ̃.'], ['Je regarde un film ce soir.', 'ʒə ʁəɡˈaʁd œ̃ fˈilm sə swˈaʁ.'],
    ['J’ai passé l’aspirateur.', 'ʒe pasˈe laspiʁatˈœʁ.'], ['N’arrête pas l’aspirateur.', 'naʁˈɛt pa laspiʁatˈœʁ.'],
    ['L’aspirateur est cassé.', 'laspiʁatˈœʁ ɛ kasˈe.'], ['Où est l’aspirateur ?', 'u ɛ laspiʁatˈœʁ?'], ['Lance la balle.', 'lˈɑ̃s la bˈal.'],
    ['Passe le sel.', 'pˈas lə sˈɛl.'], ['Arrête la musique.', 'aʁˈɛt la myzˈik.'], ['Répare l’aspirateur.', 'ʁepˈaʁ laspiʁatˈœʁ.'],
    ['Je mangeais.', 'ʒə mɑ̃ʒˈɛ.'], ['Je m’en vais me coucher.', 'ʒə mɑ̃ vˈɛ mə kuʃˈe.'], ['Je m’en vais demain.', 'ʒə mɑ̃ vˈɛ dəmˈɛ̃.'],
    ['Je ne m’en vais pas.', 'ʒə nə mɑ̃ vˈɛ pˈa.'], ['Je parle.', 'ʒə pˈaʁl.'], ['On parle.', 'ɔ̃ pˈaʁl.'], ['Je m’en fais.', 'ʒə mɑ̃ fˈɛ.'],
    ['Je pars demain.', 'ʒə pˈaʁ dəmˈɛ̃.'], ['Je ne pars pas.', 'ʒə nə pˈaʁ pˈa.'],
    ['Je pars dans dix minutes.', 'ʒə pˈaʁ dɑ̃ dˈi minˈyt.'], ['Il part.', 'il pˈaʁ.'], ['On s’en lave les mains.', 'ɔ̃ sɑ̃ lˈav le mˈɛ̃.'], ['On s’en fiche.', 'ɔ̃ sɑ̃ fˈiʃ.'],
    ['Quand je m’en vais.', 'kɑ̃ ʒə mɑ̃ vˈɛ.'], ['Je m’ennuie.', 'ʒə mɑ̃nyˈi.'], ['Il m’ennuie.', 'il mɑ̃nyˈi.'], ['On s’ennuie.', 'ɔ̃ sɑ̃nyˈi.'], ['Donne-lui.', 'dˈɔn lyˈi.'], ['Donne-lui la lampe.', 'dˈɔn lyˈi la lˈɑ̃p.'], ['Désactive le mode absence demain.', 'dezaktˈiv lə mˈɔd absˈɑ̃s dəmˈɛ̃.'],
    ['Je suis en retard.', 'ʒə sɥi ɑ̃ ʁətˈaʁ.'], ['Je suis rentré tard.', 'ʒə sɥi ʁɑ̃tʁe tˈaʁ.'], ['Elle est rentrée.', 'ɛl ɛ ʁɑ̃tʁˈe.'],
    ['Baisse la température du salon.', 'bˈɛs la tɑ̃peʁatˈyʁ dy salˈɔ̃.'], ['Quelle est la température dehors ?', 'kˈɛl ɛ la tɑ̃peʁatˈyʁ dəˈɔʁ?'],
    ['La salle de bain est humide.', 'la sˈal də bˈɛ̃ ɛt ymˈid.'], ['Est-ce que le linge est humide ?', 'ɛs kə lə lˈɛ̃ʒ ɛt ymˈid?'], ['Est-ce que la cuisine est humide ?', 'ɛs kə la kɥizˈin ɛt ymˈid?'],
    ['Baisse l’humidité du salon.', 'bˈɛs lymiditˈe dy salˈɔ̃.'], ['Est-ce que le café est chaud ?', 'ɛs kə lə kafˈe ɛ ʃˈo?'], ['Est-ce qu’il fait froid dehors ?', 'ɛs kil fˈɛ fʁwˈa dəˈɔʁ?'],
    ['Il a fait froid cette nuit dans la chambre.', 'il a fˈɛ fʁwˈa sˈɛt nyˈi dɑ̃ la ʃˈɑ̃bʁ.'],
    ['Combien a-t-il fait cette nuit à Paris ?', 'kɔ̃bjˈɛ̃ a til fˈɛ sˈɛt nyˈi a paʁˈi?'],
    ['Combien fera-t-il cette nuit dans la chambre ?', 'kɔ̃bjˈɛ̃ fəʁa tˈil sˈɛt nyˈi dɑ̃ la ʃˈɑ̃bʁ?'],
    ['Combien a-t-il dormi cette nuit ?', 'kɔ̃bjˈɛ̃ a til dɔʁmˈi sˈɛt nyˈi?'],
    ['J’ai bien dormi cette nuit dans la chambre.', 'ʒe bjˈɛ̃ dɔʁmˈi sˈɛt nyˈi dɑ̃ la ʃˈɑ̃bʁ.'],
    ['La nuit dernière, j’ai éteint la chambre.', 'la nyˈi dɛʁnjˈɛʁ, ʒe etˈɛ̃ la ʃˈɑ̃bʁ.'],
    ['Il a fait bon dans le salon aujourd’hui.', 'il a fˈɛ bˈɔ̃ dɑ̃ lə salˈɔ̃ oʒuʁdyˈi.'],
    ['Quelle a été la meilleure nuit de la semaine ?', 'kˈɛl a etˈe la mɛjˈœʁ nyˈi də la səmˈɛn?'],
    ['Combien a-t-il fait de photos aujourd’hui ?', 'kɔ̃bjˈɛ̃ a til fˈɛ də fotˈo oʒuʁdyˈi?'],
    ['Où est la télécommande ?', 'ˈu ɛ la telekɔmˈɑ̃d?'], ['Où fait-il le plus chaud en France ?', 'ˈu fɛt il lə ply ʃˈo ɑ̃ fʁˈɑ̃s?'], ['Quel est le mois le plus chaud ?', 'kˈɛl ɛ lə mwˈa lə ply ʃˈo?'],
    ['La chambre est la plus froide.', 'la ʃˈɑ̃bʁ ɛ la ply fʁwˈad.'], ['Quelle est la pièce la plus grande ?', 'kˈɛl ɛ la pjˈɛs la ply ɡʁˈɑ̃d?'], ['Éteins la pièce la plus chaude.', 'etˈɛ̃ la pjˈɛs la ply ʃˈod.'],
    ['Allume la pièce la plus froide.', 'alˈym la pjˈɛs la ply fʁwˈad.'], ['Il fait plus chaud dans le salon.', 'il fˈɛ ply ʃˈo dɑ̃ lə salˈɔ̃.'],
    ['Il s’est passé quelque chose.', 'il sɛ pasˈe kˈɛlkə ʃˈoz.'], ['J’ai passé une bonne journée.', 'ʒe pasˈe yn bˈɔn ʒuʁnˈe.'], ['Qu’est-ce qui s’est passé au travail ?', 'kɛs ki sɛ pasˈe o tʁavˈaj?'],
    ['Raconte-moi une histoire.', 'ʁakˈɔ̃t mwˈa yn istwˈaʁ.'], ['La maison a fait du bruit aujourd’hui.', 'la mɛzˈɔ̃ a fˈɛ dy bʁɥˈi oʒuʁdˈɥi.'], ['Qu’est-ce qu’on mange aujourd’hui ?', 'kɛs kɔ̃ mˈɑ̃ʒ oʒuʁdˈɥi?'],
    ['Pendant mon absence, arrose les plantes.', 'pɑ̃dɑ̃ mɔ̃n absˈɑ̃s, aʁˈoz le plˈɑ̃t.'], ['Tout s’est bien passé aujourd’hui.', 'tu sɛ bjˈɛ̃ pasˈe oʒuʁdˈɥi.'],
    ['Est-ce que la chambre est propre ?', 'ɛs kə la ʃˈɑ̃bʁ ɛ pʁˈɔpʁ?'], ['Est-ce que le salon est grand ?', 'ɛs kə lə salˈɔ̃ ɛ ɡʁˈɑ̃?'], ['Il fait froid dans la chambre.', 'il fˈɛ fʁwˈa dɑ̃ la ʃˈɑ̃bʁ.'],
    ['Est-ce que la chambre est', 'ɛs kə la ʃˈɑ̃bʁ ɛ.'], ['Combien de lits dans la chambre ?', 'kɔ̃bjˈɛ̃ də lˈi dɑ̃ la ʃˈɑ̃bʁ?'],
    ['Quelle est la température de la cuisine ?', 'kˈɛl ɛ la tɑ̃peʁatˈyʁ də la kɥizˈin?'], ['Il fait chaud dans le salon.', 'il fˈɛ ʃˈo dɑ̃ lə salˈɔ̃.'],
    ['La fenêtre du salon est restée ouverte cette nuit.', 'la fənˈɛtʁ dy salˈɔ̃ ɛ ʁɛstˈe uvˈɛʁt sˈɛt nyˈi.'], ['Laisse la fenêtre de la chambre ouverte cette nuit.', 'lˈɛs la fənˈɛtʁ də la ʃˈɑ̃bʁ uvˈɛʁt sˈɛt nyˈi.'],
    ['Est-ce que la fenêtre de la voiture est restée ouverte cette nuit ?', 'ɛs kə la fənˈɛtʁ də la vwatˈyʁ ɛ ʁɛstˈe uvˈɛʁt sˈɛt nyˈi?'], ['J’ai fermé la fenêtre du salon hier.', 'ʒe fɛʁmˈe la fənˈɛtʁ dy salˈɔ̃ jˈɛʁ.'],
    ['Éteins la radio dans dix minutes.', 'etˈɛ̃ la ʁadjˈo dɑ̃ dˈi minˈyt.'], ['Éteins le four dans vingt minutes.', 'etˈɛ̃ lə fˈuʁ dɑ̃ vˈɛ̃ minˈyt.'],
    ['Allume le salon dans dix minutes.', 'alˈym lə salˈɔ̃ dɑ̃ dˈi minˈyt.'], ['Le salon s’éteint dans dix minutes.', 'lə salˈɔ̃ setˈɛ̃ dɑ̃ dˈi minˈyt.'],
    ['La lumière s’éteint dans une heure.', 'la lymjˈɛʁ setˈɛ̃ dɑ̃z yn ˈœʁ.'], ['N’éteins pas le salon dans dix minutes.', 'netˈɛ̃ pa lə salˈɔ̃ dɑ̃ dˈi minˈyt.'],
    ['Éteins le salon à dix heures.', 'etˈɛ̃ lə salˈɔ̃ a dˈiz ˈœʁ.'], ['Éteins le salon pendant dix minutes.', 'etˈɛ̃ lə salˈɔ̃ pɑ̃dɑ̃ dˈi minˈyt.'],
    ['Éteins le salon dans dix secondes.', 'etˈɛ̃ lə salˈɔ̃ dɑ̃ dˈi səɡˈɔ̃d.'], ['Éteins le salon dans quelques minutes.', 'etˈɛ̃ lə salˈɔ̃ dɑ̃ kˈɛlk minˈyt.'],
    ['Éteins la cuisine dans une heure.', 'etˈɛ̃ la kɥizˈin dɑ̃z yn ˈœʁ.'], ['Je suis dans le salon dans dix minutes.', 'ʒə sɥi dɑ̃ lə salˈɔ̃ dɑ̃ dˈi minˈyt.'],
    ['N’annule pas la minuterie.', 'nanˈyl pa la minytʁˈi.'], ['Annule l’alarme.', 'anˈyl lalˈaʁm.'], ['Lance la minuterie.', 'lˈɑ̃s la minytʁˈi.'],
    ['J’ai annulé la minuterie.', 'ʒe anylˈe la minytʁˈi.'], ['Annule le rendez-vous.', 'anˈyl lə ʁɑ̃devˈu.'], ['Encore dix minutes.', 'ɑ̃kˈɔʁ dˈi minˈyt.'],
    ['La porte est fermée.', 'la pˈɔʁt ɛ fɛʁmˈe.'], ['La porte est verrouillée.', 'la pˈɔʁt ɛ vɛʁujˈe.'], ['J’ai fermé la porte.', 'ʒe fɛʁmˈe la pˈɔʁt.'],
    ['Le chevet est allumé.', 'lə ʃəvˈɛ ɛt alymˈe.'], ['Les lumières sont allumées.', 'le lymjˈɛʁ sɔ̃t alymˈe.'], ['La bande est éteinte.', 'la bˈɑ̃d ɛt etˈɛ̃t.'], ['Tout est éteint.', 'tˈut ɛt etˈɛ̃.'],
    ['J’ai éteint le chevet.', 'ʒe etˈɛ̃ lə ʃəvˈɛ.'], ['Est-ce que la télé est allumée ?', 'ɛs kə la telˈe ɛt alymˈe?'],
    ['Est-ce que la porte du garage est fermée ?', 'ɛs kə la pˈɔʁt dy ɡaʁˈaʒ ɛ fɛʁmˈe?'], ['Combien de temps dure le film ?', 'kɔ̃bjˈɛ̃ də tˈɑ̃ dˈyʁ lə fˈilm?'], ['Est-ce que la banque est fermée ?', 'ɛs kə la bˈɑ̃k ɛ fɛʁmˈe?'],
    ['Je me réveille à sept heures.', 'ʒə mə ʁevˈɛj a sˈɛt ˈœʁ.'], ['Je me suis réveillé à six heures.', 'ʒə mə sɥi ʁevɛjˈe a sˈiz ˈœʁ.'], ['Il m’a réveillé à cinq heures.', 'il ma ʁevɛjˈe a sˈɛ̃k ˈœʁ.'],
    ['Je dois me réveiller à sept heures.', 'ʒə dwˈa mə ʁevɛjˈe a sˈɛt ˈœʁ.'], ['Réveille-la à sept heures.', 'ʁevˈɛj la a sˈɛt ˈœʁ.'], ['Le réveil est à sept heures.', 'lə ʁevˈɛj ɛt a sˈɛt ˈœʁ.'],
    ['Mon réveil sonne à six heures.', 'mɔ̃ ʁevˈɛj sˈɔn a sˈiz ˈœʁ.'], ['J’ai mis le réveil à sept heures.', 'ʒe mˈi lə ʁevˈɛj a sˈɛt ˈœʁ.'], ['Réveille-moi tous les jours à sept heures.', 'ʁevˈɛj mwˈa tˈu le ʒˈuʁ a sˈɛt ˈœʁ.'],
    ['Réveille-moi dans dix minutes.', 'ʁevˈɛj mwˈa dɑ̃ dˈi minˈyt.'], ['Réveille-moi demain.', 'ʁevˈɛj mwˈa dəmˈɛ̃.'], ['Ne me réveille pas à sept heures.', 'nə mə ʁevˈɛj pˈa a sˈɛt ˈœʁ.'], ['N’annule pas le réveil.', 'nanˈyl pˈa lə ʁevˈɛj.'],
    ['J’ai annulé le réveil.', 'ʒe anylˈe lə ʁevˈɛj.'], ['Je n’ai pas de réveil demain.', 'ʒə ne pˈa də ʁevˈɛj dəmˈɛ̃.'], ['Le réveil n’a pas sonné.', 'lə ʁevˈɛj na pˈa sɔnˈe.'], ['Pas de réveil ce week-end.', 'pˈa də ʁevˈɛj sə wikˈɛnd.'],
    ['Révise à sept heures.', 'ʁevˈiz a sˈɛt ˈœʁ.'], ['Pas de réunion demain.', 'pˈa də ʁeynjˈɔ̃ dəmˈɛ̃.'], ['Rappelle-moi à sept heures.', 'ʁapˈɛl mwˈa a sˈɛt ˈœʁ.'],
    ['Il n’y a pas d’automatismes au salon pendant deux heures.', 'il nj a pˈa dotomatˈism o salˈɔ̃ pɑ̃dɑ̃ dˈøz ˈœʁ.'], ['N’arrête pas les règles du salon pendant deux heures.', 'naʁˈɛt pˈa le ʁˈɛɡl dy salˈɔ̃ pɑ̃dɑ̃ dˈøz ˈœʁ.'],
    ['Pas d’automatismes au salon.', 'pˈa dotomatˈism o salˈɔ̃.'], ['Pas d’automatismes au salon ce soir.', 'pˈa dotomatˈism o salˈɔ̃ sə swˈaʁ.'], ['Pas d’automatismes au salon dans deux heures.', 'pˈa dotomatˈism o salˈɔ̃ dɑ̃ dˈøz ˈœʁ.'],
    ['Pas d’automatismes à la cuisine pendant deux heures.', 'pˈa dotomatˈism a la kɥizˈin pɑ̃dɑ̃ dˈøz ˈœʁ.'], ['Pas de bruit au salon pendant deux heures.', 'pˈa də bʁɥˈi o salˈɔ̃ pɑ̃dɑ̃ dˈøz ˈœʁ.'], ['Pas de télé au salon pendant deux heures.', 'pˈa də telˈe o salˈɔ̃ pɑ̃dɑ̃ dˈøz ˈœʁ.'],
    ['Désactive les règles du salon.', 'dezaktˈiv le ʁˈɛɡl dy salˈɔ̃.'], ['Ne reprends pas les règles du salon.', 'nə ʁəpʁˈɑ̃ pˈa le ʁˈɛɡl dy salˈɔ̃.'], ['Je reprends les règles du salon.', 'ʒə ʁəpʁˈɑ̃ le ʁˈɛɡl dy salˈɔ̃.'],
    ['Les règles du salon sont en pause.', 'le ʁˈɛɡl dy salˈɔ̃ sɔ̃t ɑ̃ pˈoz.'], ['J’ai coupé les règles du salon pendant deux heures.', 'ʒe kupˈe le ʁˈɛɡl dy salˈɔ̃ pɑ̃dɑ̃ dˈøz ˈœʁ.'], ['Reprends les règles du jeu.', 'ʁəpʁˈɑ̃ le ʁˈɛɡl dy ʒˈø.'],
    ['Reprends les règles du salon dans dix minutes.', 'ʁəpʁˈɑ̃ le ʁˈɛɡl dy salˈɔ̃ dɑ̃ dˈi minˈyt.'], ['Reprends les verres du salon.', 'ʁəpʁˈɑ̃ le vˈɛʁ dy salˈɔ̃.'], ['N’annule pas la pause du salon.', 'nanˈyl pˈa la pˈoz dy salˈɔ̃.'],
    ['Mets la musique du salon en pause.', 'mˈɛ la myzˈik dy salˈɔ̃ ɑ̃ pˈoz.'], ['Mets le film en pause.', 'mˈɛ lə fˈilm ɑ̃ pˈoz.'], ['On fait une pause.', 'ɔ̃ fˈɛ yn pˈoz.'],
    ['Quelle heure est-il ?', 'kˈɛl ˈœʁ ɛtˈil?'], ['J’ai un réveil demain.', 'ʒe œ̃ ʁevˈɛj dəmˈɛ̃.'], ['Mon réveil est réglé.', 'mɔ̃ ʁevˈɛj ɛ ʁeɡlˈe.'], ['À quelle heure est le train ?', 'a kˈɛl ˈœʁ ɛ lə tʁˈɛ̃?'],
    ['À quelle heure on mange ?', 'a kˈɛl ˈœʁ ɔ̃ mˈɑ̃ʒ?'], ['À quelle heure passe le bus ?', 'a kˈɛl ˈœʁ pˈas lə bˈys?'], ['Ai-je un rendez-vous demain ?', 'ɛʒ œ̃ ʁɑ̃devˈu dəmˈɛ̃?'], ['L’aspirateur passe à dix heures.', 'laspiʁatˈœʁ pˈas a dˈiz ˈœʁ.'],
    ['À quelle heure ferme la porte ?', 'a kˈɛl ˈœʁ fˈɛʁm la pˈɔʁt?'], ['À quelle heure ferme la banque ?', 'a kˈɛl ˈœʁ fˈɛʁm la bˈɑ̃k?'], ['À quelle heure est le film ?', 'a kˈɛl ˈœʁ ɛ lə fˈilm?'], ['Bonne nuit est à dix heures.', 'bˈɔn nyˈi ɛt a dˈiz ˈœʁ.'],
    ['Tout va bien.', 'tˈu va bjˈɛ̃.'], ['Ça va bien.', 'sa va bjˈɛ̃.'], ['Il y a une alerte.', 'il i a yn alˈɛʁt.'], ['J’ai un problème.', 'ʒe œ̃ pʁoblˈɛm.'], ['Est-ce que tu vas bien ?', 'ɛs kə ty va bjˈɛ̃?'],
    ['Est-ce que maman va bien ?', 'ɛs kə mamˈɑ̃ va bjˈɛ̃?'], ['Y a-t-il une lettre ?', 'i atˈil yn lˈɛtʁ?'], ['Il fait trop froid.', 'il fˈɛ tʁo fʁwˈa.'], ['La chambre est trop humide.', 'la ʃˈɑ̃bʁ ɛ tʁop ymˈid.'], ['Arrête l’alerte.', 'aʁˈɛt lalˈɛʁt.'],
    ['Pas de bonne nuit.', 'pˈa də bˈɔn nyˈi.'], ['Pas d’aspirateur.', 'pˈa daspiʁatˈœʁ.'], ['Saute bonne nuit.', 'sˈot bˈɔn nyˈi.'], ['Remets bonne nuit.', 'ʁəmˈɛ bˈɔn nyˈi.'], ['Rétablis bonne nuit.', 'ʁetablˈi bˈɔn nyˈi.'],
    ['Remets l’aspirateur.', 'ʁəmˈɛ laspiʁatˈœʁ.'], ['Pas de pain demain.', 'pˈa də pˈɛ̃ dəmˈɛ̃.'], ['Pas de film ce soir.', 'pˈa də fˈilm sə swˈaʁ.'], ['Pas de lumière ce soir.', 'pˈa də lymjˈɛʁ sə swˈaʁ.'], ['Passe une bonne nuit.', 'pˈas yn bˈɔn nyˈi.'],
    ['Bonne nuit, à demain.', 'bˈɔn nyˈi, a dəmˈɛ̃.'], ['Bonne nuit et à ce soir.', 'bˈɔn nyˈi e a sə swˈaʁ.'], ['Je n’ai pas passé l’aspirateur ce matin.', 'ʒə ne pˈa pasˈe laspiʁatˈœʁ sə matˈɛ̃.'], ['Ne saute pas bonne nuit ce soir.', 'nə sˈot pa bˈɔn nyˈi sə swˈaʁ.'],
    ['N’annule pas l’aspirateur demain.', 'nanˈyl pa laspiʁatˈœʁ dəmˈɛ̃.'], ['Annule le rendez-vous de demain.', 'anˈyl lə ʁɑ̃devˈu də dəmˈɛ̃.'], ['Lance l’aspirateur demain.', 'lˈɑ̃s laspiʁatˈœʁ dəmˈɛ̃.'], ['Pas d’aspirateur le lundi.', 'pˈa daspiʁatˈœʁ lə lœ̃dˈi.'],
    ['Le robot est bloqué.', 'lə ʁobˈo ɛ blokˈe.'], ['L’aspirateur est coincé.', 'laspiʁatˈœʁ ɛ kwɛ̃sˈe.'], ['La serrure répond.', 'la seʁˈyʁ ʁepˈɔ̃.'], ['La serrure ne répond plus.', 'la seʁˈyʁ nə ʁepɔ̃ plˈy.'], ['Débloque le robot.', 'deblˈɔk lə ʁobˈo.'],
    ['Débloque la serrure.', 'deblˈɔk la seʁˈyʁ.'], ['Est-ce que la voiture est bloquée ?', 'ɛs kə la vwatˈyʁ ɛ blokˈe?'], ['Est-ce que la porte est bloquée ?', 'ɛs kə la pˈɔʁt ɛ blokˈe?'], ['Est-ce que maman répond ?', 'ɛs kə mamˈɑ̃ ʁepˈɔ̃?'], ['Est-ce que la serrure est bloquée ?', 'ɛs kə la seʁˈyʁ ɛ blokˈe?'],
    // Des questions et des constats, entiers ou coupés, qui nomment une ambiance ou une lampe.
    ['Est-ce que bonne nuit est', 'ɛs kə bˈɔn nyˈi ɛ.'], ['Est-ce que bonne nuit est lancé ?', 'ɛs kə bˈɔn nyˈi ɛ lɑ̃sˈe?'], ['Est-ce que soirée film', 'ɛs kə swaʁˈe fˈilm.'],
    ['Est-ce que l’ambiance soirée film est active ?', 'ɛs kə lɑ̃bjˈɑ̃s swaʁˈe fˈilm ɛt aktˈiv?'], ['Est-ce que tu as mis bonne nuit ?', 'ɛs kə ty a mˈi bˈɔn nyˈi?'], ['Qu’est-ce que bonne nuit', 'kɛs kə bˈɔn nyˈi.'],
    ['Bonne nuit est', 'bˈɔn nyˈi ɛ.'], ['L’ambiance soirée film est lancée.', 'lɑ̃bjˈɑ̃s swaʁˈe fˈilm ɛ lɑ̃sˈe.'], ['J’ai lancé bonne nuit.', 'ʒe lɑ̃sˈe bˈɔn nyˈi.'], ['Pour bonne nuit il faut', 'puʁ bˈɔn nyˈi il fˈo.'],
    ['Dis bonne nuit.', 'dˈi bˈɔn nyˈi.'], ['Ils passent une bonne nuit.', 'il pˈas yn bˈɔn nyˈi.'], ['Je te souhaite une bonne nuit.', 'ʒə tə swˈɛt yn bˈɔn nyˈi.'], ['Mets soirée foot.', 'mˈɛ swaʁˈe fˈut.'],
    ['Mets bonne humeur.', 'mˈɛ bˈɔn ymˈœʁ.'], ['Passe en mode avion.', 'pˈas ɑ̃ mˈɔd avjˈɔ̃.'], ['Boîte de nuit.', 'bwˈat də nyˈi.'], ['Mets le chevet en bleu nuit.', 'mˈɛ lə ʃəvˈɛ ɑ̃ blˈø nyˈi.'],
    ['Bonne nuit et à', 'bˈɔn nyˈi e a.'], ['Bonne nuit à toi.', 'bˈɔn nyˈi a twˈa.'], ['Lance bonne nuit dans', 'lˈɑ̃s bˈɔn nyˈi dɑ̃.'], ['Mets soirée film à', 'mˈɛ swaʁˈe fˈilm a.'],
    ['Le chevet est bleu.', 'lə ʃəvˈɛ ɛ blˈø.'], ['La bande est à vingt pour cent.', 'la bˈɑ̃d ɛt a vˈɛ̃ puʁ sˈɑ̃.'], ['Allume le chevet est-ce que', 'alˈym lə ʃəvˈɛ ɛs kə.'],
    ['Allume l’humidificateur.', 'alˈym lymidifikatˈœʁ.'], ['Éteins l’humidificateur.', 'etˈɛ̃ lymidifikatˈœʁ.'], ['Allume le radiateur.', 'alˈym lə ʁadjatˈœʁ.'],
    ['Éteins le radiateur.', 'etˈɛ̃ lə ʁadjatˈœʁ.'], ['Allume le climatiseur.', 'alˈym lə klimatizˈœʁ.'], ['Allume l’ordinateur.', 'alˈym lɔʁdinatˈœʁ.'],
    ['Allume la ventilation.', 'alˈym la vɑ̃tilasjˈɔ̃.'], ['N’allume pas le ventilateur.', 'nalˈym pa lə vɑ̃tilatˈœʁ.'], ['N’éteins pas le déshumidificateur.', 'netˈɛ̃ pa lə dezymidifikatˈœʁ.'],
    ['Allume le ventilateur de la chambre.', 'alˈym lə vɑ̃tilatˈœʁ də la ʃˈɑ̃bʁ.'], ['Allume le ventilateur demain.', 'alˈym lə vɑ̃tilatˈœʁ dəmˈɛ̃.'],
    ['Allume le ventilateur dans dix minutes.', 'alˈym lə vɑ̃tilatˈœʁ dɑ̃ dˈi minˈyt.'], ['Le ventilateur s’éteint dans dix minutes.', 'lə vɑ̃tilatˈœʁ setˈɛ̃ dɑ̃ dˈi minˈyt.'],
    ['J’arrête le ventilateur dans dix minutes.', 'ʒaʁˈɛt lə vɑ̃tilatˈœʁ dɑ̃ dˈi minˈyt.'], ['N’éteins pas le ventilateur dans dix minutes.', 'netˈɛ̃ pa lə vɑ̃tilatˈœʁ dɑ̃ dˈi minˈyt.'],
    ['Éteins le ventilateur pendant dix minutes.', 'etˈɛ̃ lə vɑ̃tilatˈœʁ pɑ̃dɑ̃ dˈi minˈyt.'], ['Éteins le radiateur dans dix minutes.', 'etˈɛ̃ lə ʁadjatˈœʁ dɑ̃ dˈi minˈyt.'],
    ['N’allume pas le ventilateur pendant dix minutes.', 'nalˈym pa lə vɑ̃tilatˈœʁ pɑ̃dɑ̃ dˈi minˈyt.'], ['J’ai allumé le ventilateur pendant dix minutes.', 'ʒe alymˈe lə vɑ̃tilatˈœʁ pɑ̃dɑ̃ dˈi minˈyt.'],
    ['Le ventilateur tourne pendant dix minutes.', 'lə vɑ̃tilatˈœʁ tˈuʁn pɑ̃dɑ̃ dˈi minˈyt.'], ['Allume le radiateur pendant dix minutes.', 'alˈym lə ʁadjatˈœʁ pɑ̃dɑ̃ dˈi minˈyt.'],
    ['Allume le salon pendant dix minutes.', 'alˈym lə salˈɔ̃ pɑ̃dɑ̃ dˈi minˈyt.'], ['Allume le ventilateur pendant', 'alˈym lə vɑ̃tilatˈœʁ pɑ̃dɑ̃.'], ['Allume le ventilateur pendant la nuit.', 'alˈym lə vɑ̃tilatˈœʁ pɑ̃dɑ̃ la nyˈi.'],
    ['N’annule pas la minuterie du ventilateur.', 'nanˈyl pa la minytʁˈi dy vɑ̃tilatˈœʁ.'], ['Allume le ventilateur s’il fait chaud.', 'alˈym lə vɑ̃tilatˈœʁ sil fˈɛ ʃˈo.'],
    ['Le ventilateur est allumé.', 'lə vɑ̃tilatˈœʁ ɛt alymˈe.'], ['Le ventilateur est éteint.', 'lə vɑ̃tilatˈœʁ ɛt etˈɛ̃.'], ['J’ai allumé le ventilateur.', 'ʒe alymˈe lə vɑ̃tilatˈœʁ.'],
    ['J’ai éteint le ventilateur.', 'ʒe etˈɛ̃ lə vɑ̃tilatˈœʁ.'], ['J’ai arrêté le déshumidificateur.', 'ʒe aʁɛtˈe lə dezymidifikatˈœʁ.'],
    ['Qui a allumé le ventilateur ?', 'ki a alymˈe lə vɑ̃tilatˈœʁ?'], ['Le ventilateur était dans le salon.', 'lə vɑ̃tilatˈœʁ etˈɛ dɑ̃ lə salˈɔ̃.'],
    ['C’était le ventilateur.', 'setˈɛ lə vɑ̃tilatˈœʁ.'], ['C’était le ventilateur du salon.', 'setˈɛ lə vɑ̃tilatˈœʁ dy salˈɔ̃.'], ['Était-ce le ventilateur ?', 'etˈɛs lə vɑ̃tilatˈœʁ?'],
    ['Mais le ventilateur est en marche.', 'mˈɛ lə vɑ̃tilatˈœʁ ɛt ɑ̃ mˈaʁʃ.'], ['Le ventilateur est en marche.', 'lə vɑ̃tilatˈœʁ ɛt ɑ̃ mˈaʁʃ.'], ['Répare le ventilateur.', 'ʁepˈaʁ lə vɑ̃tilatˈœʁ.'], ['Où est le ventilateur ?', 'u ɛ lə vɑ̃tilatˈœʁ?'], ['Le ventilateur.', 'lə vɑ̃tilatˈœʁ.'],
    ['Le ventilateur tourne.', 'lə vɑ̃tilatˈœʁ tˈuʁn.'], ['Le déshumidificateur est allumé.', 'lə dezymidifikatˈœʁ ɛt alymˈe.'], ['Le déshumidificateur est éteint.', 'lə dezymidifikatˈœʁ ɛt etˈɛ̃.'],
    ['Est-ce que l’humidificateur est allumé ?', 'ɛs kə lymidifikatˈœʁ ɛt alymˈe?'], ['Pourquoi le radiateur est allumé ?', 'puʁkwˈa lə ʁadjatˈœʁ ɛt alymˈe?'], ['Est-ce que le ventilateur est cassé ?', 'ɛs kə lə vɑ̃tilatˈœʁ ɛ kasˈe?'],
    ['Pourquoi pas le ventilateur ?', 'puʁkwˈa pˈa lə vɑ̃tilatˈœʁ?'], ['Pourquoi le ventilateur', 'puʁkwˈa lə vɑ̃tilatˈœʁ.'], ['Est-ce que le ventilateur est', 'ɛs kə lə vɑ̃tilatˈœʁ ɛ.'],
    ['Est-ce que le déshumidificateur', 'ɛs kə lə dezymidifikatˈœʁ.'], ['Pourquoi allumer le ventilateur ?', 'puʁkwˈa alymˈe lə vɑ̃tilatˈœʁ?'], ['Pourquoi éteindre le déshumidificateur ?', 'puʁkwˈa etˈɛ̃dʁ lə dezymidifikatˈœʁ?'],
    ['Quelqu’un est passé en mon absence.', 'kɛlkˈœ̃ ɛ pasˈe ɑ̃ mɔ̃n absˈɑ̃s.'], ['Quelqu’un est passé.', 'kɛlkˈœ̃ ɛ pasˈe.'], ['Est-ce que le facteur est passé ?', 'ɛs kə lə faktˈœʁ ɛ pasˈe?'], ['Est-ce que l’aspirateur est passé ?', 'ɛs kə laspiʁatˈœʁ ɛ pasˈe?'],
    ['Qui est passé devant ?', 'ki ɛ pasˈe dəvˈɑ̃?'], ['Quelqu’un a éteint le salon en mon absence.', 'kɛlkˈœ̃ a etˈɛ̃ lə salˈɔ̃ ɑ̃ mɔ̃n absˈɑ̃s.'], ['Qui a éteint le salon ?', 'ki a etˈɛ̃ lə salˈɔ̃?'], ['En mon absence, éteins le salon.', 'ɑ̃ mɔ̃n absˈɑ̃s, etˈɛ̃ lə salˈɔ̃.'],
    ['Il y a quelqu’un dans le salon.', 'il i a kɛlkˈœ̃ dɑ̃ lə salˈɔ̃.'], ['Il n’y a personne dans la chambre.', 'il nj a pɛʁsˈɔn dɑ̃ la ʃˈɑ̃bʁ.'], ['Y a-t-il quelqu’un à la porte ?', 'i atˈil kɛlkˈœ̃ a la pˈɔʁt?'], ['Le salon est vide.', 'lə salˈɔ̃ ɛ vˈid.'],
    ['Vide le salon.', 'vˈid lə salˈɔ̃.'], ['Je suis dans la chambre.', 'ʒə sɥi dɑ̃ la ʃˈɑ̃bʁ.'], ['Est-ce que la ligne est occupée ?', 'ɛs kə la lˈiɲ ɛt ɔkypˈe?'], ['S’il y a quelqu’un, éteins le salon.', 'sil i a kɛlkˈœ̃, etˈɛ̃ lə salˈɔ̃.'],
    ['La fenêtre du salon est ouverte.', 'la fənˈɛtʁ dy salˈɔ̃ ɛt uvˈɛʁt.'], ['Ouvre la fenêtre du salon.', 'ˈuvʁ la fənˈɛtʁ dy salˈɔ̃.'], ['Ferme la fenêtre de la chambre.', 'fˈɛʁm la fənˈɛtʁ də la ʃˈɑ̃bʁ.'],
    ['J’ai ouvert la fenêtre de la chambre.', 'ʒe uvˈɛʁ la fənˈɛtʁ də la ʃˈɑ̃bʁ.'], ['Est-ce que la fenêtre de la voiture est ouverte ?', 'ɛs kə la fənˈɛtʁ də la vwatˈyʁ ɛt uvˈɛʁt?'], ['Est-ce que la fenêtre du salon', 'ɛs kə la fənˈɛtʁ dy salˈɔ̃.'],
    ['Est-ce que la fenêtre du salon est cassée ?', 'ɛs kə la fənˈɛtʁ dy salˈɔ̃ ɛ kasˈe?'], ['La fenêtre de la chambre est fermée.', 'la fənˈɛtʁ də la ʃˈɑ̃bʁ ɛ fɛʁmˈe.'],
    ['Il verrouille la porte.', 'il vɛʁˈuj la pˈɔʁt.'], ['Apprends toutes les langues.', 'apʁˈɑ̃ tˈut le lˈɑ̃ɡ.'], ['Quelles langues sont parlées ici ?', 'kˈɛl lˈɑ̃ɡ sɔ̃ paʁlˈe isˈi?'],
    // Ce qui ressemble à « augmente le chevet » et à « lance le robot ».
    ['On monte le chevet.', 'ɔ̃ mˈɔ̃t lə ʃəvˈɛ.'], ['On monte le cheval.', 'ɔ̃ mˈɔ̃t lə ʃəvˈal.'], ['On demande le chevet.', 'ɔ̃ dəmˈɑ̃d lə ʃəvˈɛ.'],
    ['Grâce au robot.', 'ɡʁˈas o ʁobˈo.'], ['Ils lancent leur robot.', 'il lˈɑ̃s lœʁ ʁobˈo.'],
    ['J’ai de la température.', 'ʒe də la tɑ̃peʁatˈyʁ.'], ['Combien ça coûte ?', 'kɔ̃bjˈɛ̃ sa kˈut?'],
];
// La synthèse tire au sort sa prononciation : la même liste, dite une seule fois, a donné de 11 à 18 ordres à redire sur 92.
// Pareil pour une prise, dite par son nom.
const PLUG_TIMER_ORDERS = [
    ['Éteins le ventilateur dans trente minutes.', 'etˈɛ̃ lə vɑ̃tilatˈœʁ dɑ̃ tʁˈɑ̃t minˈyt.', 'minuterie:30:prise ventilateur'],
    ['Éteins le ventilateur dans dix minutes.', 'etˈɛ̃ lə vɑ̃tilatˈœʁ dɑ̃ dˈi minˈyt.', 'minuterie:10:prise ventilateur'],
    ['Éteins le ventilateur dans une heure.', 'etˈɛ̃ lə vɑ̃tilatˈœʁ dɑ̃z yn ˈœʁ.', 'minuterie:60:prise ventilateur'],
    ['Arrête le ventilateur dans vingt minutes.', 'aʁˈɛt lə vɑ̃tilatˈœʁ dɑ̃ vˈɛ̃ minˈyt.', 'minuterie:20:prise ventilateur'],
    ['Éteins le déshumidificateur dans deux heures.', 'etˈɛ̃ lə dezymidifikatˈœʁ dɑ̃ dˈøz ˈœʁ.', 'minuterie:120:prise deshumidificateur'],
    ['Dans dix minutes, éteins le ventilateur.', 'dɑ̃ dˈi minˈyt, etˈɛ̃ lə vɑ̃tilatˈœʁ.', 'minuterie:10:prise ventilateur'],
    ['Annule la minuterie du ventilateur.', 'anˈyl la minytʁˈi dy vɑ̃tilatˈœʁ.', 'annuler:prise ventilateur'],
    ['Dans combien de temps le ventilateur s’éteint ?', 'dɑ̃ kɔ̃bjˈɛ̃ də tˈɑ̃ lə vɑ̃tilatˈœʁ setˈɛ̃?', 'question:timers:prise ventilateur:'],
    // Jamais écoutées pendant la mise au point.
    ['Éteins le ventilateur du salon dans une demi-heure.', 'etˈɛ̃ lə vɑ̃tilatˈœʁ dy salˈɔ̃ dɑ̃z yn dəmi ˈœʁ.', 'minuterie:30:prise ventilateur'],
    ['Arrête le déshumidificateur dans une heure et demie.', 'aʁˈɛt lə dezymidifikatˈœʁ dɑ̃z yn ˈœʁ e dəmˈi.', 'minuterie:90:prise deshumidificateur'],
    ['Peux-tu éteindre le ventilateur dans quinze minutes ?', 'pˈø ty etˈɛ̃dʁ lə vɑ̃tilatˈœʁ dɑ̃ kˈɛ̃z minˈyt?', 'minuterie:15:prise ventilateur'],
    ['Dans combien de temps le ventilateur s’arrête ?', 'dɑ̃ kɔ̃bjˈɛ̃ də tˈɑ̃ lə vɑ̃tilatˈœʁ saʁˈɛt?', 'question:timers:prise ventilateur:'],
];
// Allumer une prise pour un temps choisi.
const PLUG_SPAN_ORDERS = [
    ['Allume le ventilateur pendant trente minutes.', 'alˈym lə vɑ̃tilatˈœʁ pɑ̃dɑ̃ tʁˈɑ̃t minˈyt.', 'pendant:30:prise ventilateur'],
    ['Allume le ventilateur pendant dix minutes.', 'alˈym lə vɑ̃tilatˈœʁ pɑ̃dɑ̃ dˈi minˈyt.', 'pendant:10:prise ventilateur'],
    ['Allume le ventilateur pendant une heure.', 'alˈym lə vɑ̃tilatˈœʁ pɑ̃dɑ̃t yn ˈœʁ.', 'pendant:60:prise ventilateur'],
    ['Allume le ventilateur pour vingt minutes.', 'alˈym lə vɑ̃tilatˈœʁ puʁ vˈɛ̃ minˈyt.', 'pendant:20:prise ventilateur'],
    ['Allume le déshumidificateur pendant deux heures.', 'alˈym lə dezymidifikatˈœʁ pɑ̃dɑ̃ dˈøz ˈœʁ.', 'pendant:120:prise deshumidificateur'],
    ['Mets le ventilateur en marche pendant une demi-heure.', 'mˈɛ lə vɑ̃tilatˈœʁ ɑ̃ mˈaʁʃ pɑ̃dɑ̃t yn dəmi ˈœʁ.', 'pendant:30:prise ventilateur'],
    ['Pendant dix minutes, allume le ventilateur.', 'pɑ̃dɑ̃ dˈi minˈyt, alˈym lə vɑ̃tilatˈœʁ.', 'pendant:10:prise ventilateur'],
    // Jamais écoutées pendant la mise au point.
    ['Allume le ventilateur du salon pendant un quart d’heure.', 'alˈym lə vɑ̃tilatˈœʁ dy salˈɔ̃ pɑ̃dɑ̃t œ̃ kˈaʁ dˈœʁ.', 'pendant:15:prise ventilateur'],
    ['Allume le déshumidificateur pendant une heure et demie.', 'alˈym lə dezymidifikatˈœʁ pɑ̃dɑ̃t yn ˈœʁ e dəmˈi.', 'pendant:90:prise deshumidificateur'],
    ['Peux-tu allumer le ventilateur pendant quinze minutes ?', 'pˈø ty alymˈe lə vɑ̃tilatˈœʁ pɑ̃dɑ̃ kˈɛ̃z minˈyt?', 'pendant:15:prise ventilateur'],
];
const TAKES = 3;

const digest = (data) => crypto.createHash('sha256').update(data).digest('hex');
const percent = (part, total) => `${part}/${total} (${(100 * part / total).toFixed(1).replace('.', ',')} %)`;
const print = (line) => console.log(line);

function toWav(samples) {
    const wav = Buffer.alloc(44 + 2 * samples.length);
    wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(SAMPLE_RATE, 24); wav.writeUInt32LE(2 * SAMPLE_RATE, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
    wav.write('data', 36); wav.writeUInt32LE(2 * samples.length, 40);
    samples.forEach((x, i) => wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + 2 * i));
    return wav;
}

function to16k({ samples, sampleRate }) {
    const { LinearResampler } = require('sherpa-onnx-node');
    return new LinearResampler(sampleRate, SAMPLE_RATE).resample(samples, true);
}

// Chaque phrase : { text, intent, speaker, file }, le son converti en 16 kHz dans `file`.
async function readMassive() {
    const index = path.join(DATA, 'massive.json');
    if (fs.existsSync(index)) return JSON.parse(fs.readFileSync(index));
    print('Téléchargement de Speech-MASSIVE (700 Mo)…');
    const { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects } = await import('hyparquet');
    const { readWave } = require('sherpa-onnx-node');
    const groups = [];
    for (const shard of SHARDS) {
        const file = await asyncBufferFromUrl({ url: `${MASSIVE}/${shard}.parquet` });
        const metadata = await parquetMetadataAsync(file);
        let rowStart = 0;
        for (const { num_rows: rows } of metadata.row_groups) {
            groups.push({ shard, file, metadata, rowStart, rowEnd: rowStart + Number(rows), phrases: [] });
            rowStart += Number(rows);
        }
    }
    fs.mkdirSync(path.join(DATA, 'massive'), { recursive: true });
    const left = [...groups];
    await Promise.all([1, 2, 3, 4].map(async () => {
        for (let group; (group = left.shift());) {
            const { shard, phrases, ...options } = group;
            const rows = await parquetReadObjects({ ...options, columns: ['utt', 'intent_str', 'speaker_id', 'audio'], utf8: false });
            const text = (value) => typeof value === 'string' ? value : Buffer.from(value).toString();
            rows.forEach((row, i) => {
                const file = path.join('massive', `${shard.slice(0, 16)}-${options.rowStart + i}.wav`);
                const target = path.join(DATA, file);
                fs.writeFileSync(target, row.audio.bytes);
                fs.writeFileSync(target, toWav(to16k(readWave(target))));
                phrases.push({ text: text(row.utt), intent: text(row.intent_str), speaker: text(row.speaker_id), file });
            });
        }
    }));
    const all = groups.flatMap(({ phrases }) => phrases);
    fs.writeFileSync(index, JSON.stringify(all));
    return all;
}

// Des phrases [texte, sons, effet attendu], `takes` fois chacune par voix de synthèse : { text, sounds, expected, file, model, sid }.
function listSynthetic(list, takes = TAKES) {
    return SYNTHETIC.flatMap((model) => Array.from({ length: model.speakers }, (_, sid) => {
        const said = new Map();
        return list.flatMap((phrase) => Array(takes).fill(phrase)).map(([text, sounds, expected = null]) => {
            const take = said.get(text) ?? 0;
            said.set(text, take + 1);
            // Les sons dans le nom : une phrase changée est redite.
            return { text, sounds, expected, file: path.join('piper', `${model.name}-${sid}-${digest(sounds).slice(0, 8)}-${take}.wav`), model, sid };
        });
    })).flat();
}

// Une voix de synthèse bafouille parfois une phrase très courte : 4 s de bruits de bouche pour « bonne nuit », où personne n'entendrait rien. Se voit à
// la durée, sans regarder ce qui a été entendu : sur 1 900 sons bien dits, 0,103 s par son de la prononciation au plus, les 4 du début et de la fin compris.
const MAX_SOUND_SECONDS = 0.12;
function isGarbled(seconds, sounds) {
    return seconds > MAX_SOUND_SECONDS * (sounds.replace(/\P{L}/gu, '').length + 4);
}

// Les mêmes, une fois dites : seuls les sons qui manquent sont fabriqués, et ceux que la synthèse a ratés ne sont pas rendus.
async function readSynthetic(list, takes = TAKES, load = loadTts) {
    const phrases = listSynthetic(list, takes);
    let loaded = {};
    let made = 0;
    for (const { text, sounds, file, model, sid } of phrases) {
        const target = path.join(DATA, file);
        if (fs.existsSync(target)) continue;
        // Un seul modèle en mémoire à la fois.
        if (loaded.model !== model) loaded = { model, tts: await load(model) };
        fs.mkdirSync(path.dirname(target), { recursive: true });
        // Renommé une fois entier : un arrêt ne laisse pas un son coupé, que la reprise écouterait.
        fs.writeFileSync(`${target}.partiel`, toWav(to16k(loaded.tts.generate({
            text, sid, speed: 1, generationConfig: { sid, speed: 1, phonemeCodepoints: [Array.from(sounds.normalize('NFD'), (c) => c.codePointAt(0))] },
        }))));
        fs.renameSync(`${target}.partiel`, target);
        if (++made % 50 === 0) await freeMemory();
    }
    const clear = phrases.filter(({ file, sounds }) => !isGarbled((fs.statSync(path.join(DATA, file)).size - 44) / 2 / SAMPLE_RATE, sounds));
    if (clear.length < phrases.length) {
        const lost = Map.groupBy(phrases.filter((phrase) => !clear.includes(phrase)), ({ text }) => text);
        print(`Ratés par la synthèse, pas écoutés : ${percent(phrases.length - clear.length, phrases.length)} : ${[...lost].map(([text, { length }]) => `« ${text} » × ${length}`).join(', ')}`);
    }
    return clear;
}

// Comme les flux (ecoute.js), un son de sherpa n'est rendu que par le ramasse-miettes, puis au tour suivant : sans cela, 2 Mo par son, 4 Go avant la fin.
async function freeMemory() {
    global.gc?.();
    await new Promise(setImmediate);
}

async function loadTts({ name, sha256 }) {
    const folder = path.join(DATA, name);
    if (!fs.existsSync(folder)) await fetchPiper(name, sha256);
    return createTts(name, folder);
}

async function fetchPiper(name, sha256) {
    print(`Téléchargement de ${name}…`);
    const res = await fetch(`${PIPER}/${name}.tar.bz2`);
    if (!res.ok) throw new Error(`${name} : ${res.status}`);
    const data = Buffer.from(await res.arrayBuffer());
    if (digest(data) !== sha256) throw new Error(`${name} : le fichier reçu n'est pas celui attendu`);
    const archive = path.join(DATA, `${name}.tar.bz2`);
    fs.writeFileSync(archive, data);
    // Une extraction interrompue ne doit pas passer pour un modèle entier.
    const temporary = fs.mkdtempSync(path.join(DATA, 'extraction-'));
    await promisify(execFile)('tar', ['-xjf', archive, '--no-same-owner', '-C', temporary]);
    fs.renameSync(path.join(temporary, name), path.join(DATA, name));
    fs.rmdirSync(temporary);
    fs.unlinkSync(archive);
}

function createTts(name, folder) {
    const { OfflineTts } = require('sherpa-onnx-node');
    return new OfflineTts({
        model: {
            vits: {
                model: path.join(folder, `${name.replace('vits-piper-', '')}.onnx`),
                tokens: path.join(folder, 'tokens.txt'),
            },
            numThreads: 2, provider: 'cpu', debug: 0,
        },
    });
}

// Ce qui change le texte entendu : les modèles, leurs réglages et la lecture d'un son. Le reste de src/voix ne fait que le comprendre.
const LISTENING = ['../src/voix/ecoute.js', '../src/voix/modeles.js', '../src/helpers/wav.js', '../node_modules/sherpa-onnx-node/package.json'].map((file) => path.join(__dirname, file));
function createEars() {
    const heard = Ecoutes.open(DATA, Reprise.codeOf(LISTENING));
    return [new LocalEar(), new LocalEar()].map(heard.wrap);
}

// Écoute toutes les phrases, sur deux processus. Celles qui ont une maison (`house`) comme un ordre, réécoute comprise ; les autres
// pour l'empreinte seule. Chacune reçoit `seconds`, `heard`, et `done` et `isProposal` (l'ordre) ou `voice`. `progress` : ce qui est
// déjà écouté (reprise-mesure.js). Rend le nombre de phrases écoutées cette fois, et les ms par phrase.
async function listenAll(phrases, progress = new Map(), ears = createEars()) {
    const keyOf = ({ house, file }) => `${house ? 'ordre' : 'voix'}:${file}`;
    const left = phrases.filter((phrase) => !progress.get(keyOf(phrase)));
    const count = left.length;
    const started = Date.now();
    try {
        await Promise.all(ears.flatMap((ear) => [ear, ear]).map(async (ear) => {
            for (let phrase; (phrase = left.shift());) {
                const samples = readWav(fs.readFileSync(path.join(DATA, phrase.file)).subarray(0, 44 + 10 * 2 * SAMPLE_RATE));
                const seconds = samples.length / SAMPLE_RATE;
                const { text, print: voice, order } = phrase.house ? await hear(ear, samples, phrase.house) : await ear.listen(samples, { needsText: false });
                progress.set(keyOf(phrase), order ? { seconds, heard: text, done: effect(order), isProposal: isProposal(order), advice: order.advice } : { seconds, voice: Array.from(voice) });
            }
        }));
    } finally {
        left.length = 0;
        ears.forEach((ear) => ear.stop());
    }
    for (const phrase of phrases) Object.assign(phrase, progress.get(keyOf(phrase)));
    return { count, pace: count && (Date.now() - started) / count };
}

const nameTargets = (targets) => targets?.map(({ lamp, room, plug }) => (plug ? `prise ${plug.id}` : room ?? lamp.id)).join();
// Ce que l'ordre fait, sous une forme qui se compare ; null : rien.
function effect(order) {
    if (order.type === 'refused') return null;
    if (order.type === 'switch') return effect(order.meant);
    if (order.type === 'ambiance') return order.id;
    if (order.type === 'door') return `porte:${order.action}`;
    if (order.type === 'plugs') return `prise:${order.orders.map(({ id }) => id).sort().join()}:${order.orders[0].isActive ? 'on' : 'off'}`;
    if (order.type === 'robot') return `robot:${order.action}`;
    if (order.type === 'absence') return `absence:${order.isActive}`;
    if (order.type === 'timer') {
        const targets = Array.isArray(order.targets) ? nameTargets(order.targets) : order.targets ?? 'la seule';
        return order.action === 'set' ? `${order.turnsOn ? 'pendant' : 'minuterie'}:${order.minutes}:${targets}` : `annuler:${targets}`;
    }
    if (order.type === 'alarm') {
        if (order.action === 'stop') return 'réveil arrêté';
        if (order.action === 'cancel') return `pas de réveil:${order.day ?? ''}`;
        const time = [Math.floor(order.minute / 60), order.minute % 60].map((part) => String(part).padStart(2, '0')).join(':');
        return `réveil:${time}:${order.day ?? ''}:${order.targets?.map(({ lamp, room }) => room ?? lamp.id).join() ?? ''}`;
    }
    if (order.type === 'pause') {
        const rooms = Array.isArray(order.rooms) ? order.rooms.join() : order.rooms ?? 'la seule';
        return order.action === 'set' ? `pause:${order.minutes}:${rooms}` : `reprise:${rooms}`;
    }
    if (order.type === 'skip') return `${order.action === 'skip' ? 'sauter' : 'rétablir'}:${order.what?.id ?? order.what?.action ?? ''}:${order.day ?? ''}:${order.part ?? ''}`;
    if (order.type === 'question' && order.about === 'climate') {
        if (order.most) return `le plus:${order.most}`;
        const what = order.asked ?? order.measures.map((name) => ({ temperature: 'température', humidity: 'humidité' })[name]).join('+');
        return `${order.span ? `${order.span} ` : ''}${what}:${order.sensors.map(({ room }) => room).join()}`;
    }
    if (order.type === 'question' && order.about === 'visits') return `passages:${order.asked}:${order.sensors?.map(({ room }) => room).join() ?? ''}`;
    if (order.type === 'question' && order.about === 'presence') return `presence:${order.asked}:${order.sensors?.map(({ room }) => room).join() ?? ''}`;
    if (order.type === 'question' && order.about === 'windows') return `${order.span ? `${order.span} ` : ''}fenetre:${order.asked ?? ''}:${order.sensors.map(({ room }) => room).join()}`;
    if (order.type === 'question' && order.about === 'journal') return `journal:${order.period}`;
    if (order.type === 'question') {
        const targets = order.plugs?.map(({ id }) => id).sort().join() ?? nameTargets(order.targets) ?? '';
        const plan = order.about === 'schedules' ? `:${order.what?.id ?? order.what?.action ?? ''}` : order.about === 'alerts' ? `:${order.only ?? ''}` : order.about === 'device' ? `:${order.device}` : '';
        return `question:${order.about}${order.withPlugs ? '+prises' : ''}:${order.day ?? targets}:${order.asked ?? ''}${plan}`;
    }
    return JSON.stringify(order.orders.map(({ id, isActive, color, brightness }) => [id, isActive, color, brightness]).sort());
}
const toEffect = (expected) => typeof expected === 'string' ? expected
    : effect({ type: 'lamps', orders: Object.entries(expected).map(([id, settings]) => ({ id, ...settings })) });

function wordErrors(phrases) {
    const split = (text) => text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
    let errors = 0;
    let total = 0;
    for (const { text, heard } of phrases) {
        const [a, b] = [split(text), split(heard)];
        let row = Array.from({ length: b.length + 1 }, (_, i) => i);
        a.forEach((word, i) => {
            const next = [i + 1];
            b.forEach((other, j) => next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + (word === other ? 0 : 1))));
            row = next;
        });
        errors += row[b.length];
        total += a.length;
    }
    return percent(errors, total);
}

// Un réveil n'est ni réglé ni coupé, ni une pièce mise en pause, ni un horaire sauté ou rétabli, ni une ambiance mal entendue (« mais bonne nuit ») lancée, ni une pièce mal entendue (« il sent le salon ») éteinte, ni une lampe ou une prise (« il sent le chevet ») allumée ou éteinte, avant d'avoir été lu et confirmé dans la page.
const isProposal = ({ type, action, isUnsure }) => isUnsure === true || (type === 'alarm' && action !== 'stop') || (type === 'pause' && action === 'set') || type === 'skip' || type === 'roomsOff' || type === 'switch';

function report(title, phrases) {
    const results = phrases.map((phrase) => {
        const { done, wanted } = phrase;
        return { ...phrase, outcome: done === wanted ? 'juste' : done === null ? 'rien' : phrase.isProposal ? 'proposé' : 'faux' };
    });
    const count = (outcome) => percent(results.filter((r) => r.outcome === outcome).length, results.length);
    print(`\n${title}\n  mots faux : ${wordErrors(phrases)}`);
    print(`  bon ordre : ${count('juste')} ; rien fait, à redire : ${count('rien')} ; mauvais ordre : ${count('faux')}`);
    const toConfirm = results.filter((r) => r.outcome === 'juste' && r.isProposal).length;
    if (toConfirm) print(`  dont bons ordres à confirmer d'un toucher : ${percent(toConfirm, results.length)}`);
    if (phrases.some((phrase) => phrase.isProposal)) print(`  mal entendu, montré et à ne pas confirmer : ${count('proposé')}`);
    for (const { text, heard, outcome, done, advice } of results) if (outcome !== 'juste') print(`    ${outcome} : « ${text} » entendu « ${heard} »${done === null ? '' : ` → ${done}`}${advice ? ` ; conseil : ${advice}` : ''}`);
}

function reportUnwanted(title, phrases) {
    const wrong = phrases.filter(({ done }) => done !== null);
    print(`\n${title} : ${percent(wrong.length, phrases.length)} déclenchent un ordre`);
    if (wrong.some(({ isProposal }) => isProposal)) print(`  dont seulement proposés, à ne pas confirmer : ${wrong.filter(({ isProposal }) => isProposal).length}`);
    for (const { text, heard, done, isProposal } of wrong) print(`    ${isProposal ? 'proposé : ' : ''}« ${text} » entendu « ${heard} » → ${done}`);
}

// Une partie : `prepare(fois)` rend les phrases à écouter, `tell(phrases)` écrit leur résultat une fois écoutées.
// Des phrases dites par les voix de synthèse : `list`, et `times` si ce n'est pas TAKES.
const spoken = (key, title, list, { times = TAKES, tell = (phrases) => report(title, phrases) } = {}) => ({
    key, title, list, times, tell,
    prepare: async (takes = times) => (await readSynthetic(list, takes)).map((phrase) => ({ ...phrase, house: DEMO, wanted: phrase.expected && toEffect(phrase.expected) })),
});

// Ce que de vraies personnes demandent à leur assistant. Un nom d'assistant au début n'est pas un ordre de cette maison : on y parle après avoir appuyé sur un bouton.
const REAL = [
    [/^iot_hue/, 'Phrases de lampes de Speech-MASSIVE, écrites', 'donnent un ordre ; les autres sont refusées'],
    [/^iot_cleaning/, "Phrases d'aspirateur du même jeu, écrites", 'donnent un ordre'],
    [/^alarm/, 'Phrases de réveil du même jeu, écrites', 'proposent quelque chose'],
];
async function preparePeople() {
    const massive = await readMassive();
    return REAL.flatMap(([intents], group) => massive.filter(({ intent, text }) => intents.test(intent) && !/\b(olly|alexa|siri|google)\b/.test(text))
        .map((phrase) => ({ ...phrase, group, wanted: effect(understand(phrase.text, BIG_HOUSE)) })))
        // Refusée même écrite : rien à écouter, elle ne fait que compter.
        .map((phrase) => (phrase.wanted === null ? { ...phrase, isWritten: true } : { ...phrase, house: BIG_HOUSE }));
}
function tellPeople(phrases) {
    for (const [group, [, title, result]] of REAL.entries()) {
        const all = phrases.filter((phrase) => phrase.group === group);
        const clear = all.filter(({ isWritten }) => !isWritten);
        print(`\n${title} : ${percent(clear.length, all.length)} ${result}.`);
        report('Les mêmes, dites par de vraies personnes', clear);
    }
}

const isUnrelated = ({ intent }) => !/^(iot|alarm)/.test(intent);
async function prepareUnrelated() {
    const unrelated = (await readMassive()).filter(isUnrelated);
    const said = new Set(unrelated.filter(({ text }) => text.split(' ').length <= 6).slice(0, OFF_TOPIC));
    return unrelated.map((phrase) => (said.has(phrase) ? { ...phrase, house: BIG_HOUSE } : { ...phrase, isWritten: true }));
}
function tellUnrelated(phrases) {
    const obeyed = phrases.filter(({ text }) => understand(text, BIG_HOUSE).type !== 'refused');
    print(`\nPhrases sans rapport, écrites : ${percent(obeyed.length, phrases.length)} déclenchent un ordre`);
    for (const { text } of obeyed) print(`    « ${text} »`);
    reportUnwanted('Phrases sans rapport avec les lampes', phrases.filter(({ isWritten }) => !isWritten));
}

async function prepareVoices() {
    const bySpeaker = Map.groupBy(await readMassive(), ({ speaker }) => speaker);
    return [...bySpeaker.values()].filter((phrases) => phrases.length >= MIN_PHRASES).slice(TUNING_SPEAKERS)
        .flatMap((phrases) => phrases.slice(0, Voix.PHRASES.length + ORDERS_PER_SPEAKER));
}
function tellVoices(phrases) {
    const lessons = Voix.PHRASES.length;
    const people = [...Map.groupBy(phrases, ({ speaker }) => speaker).values()];
    const trials = [];
    for (const [i, owner] of people.entries()) {
        const voices = [{ prints: owner.slice(0, lessons).map(({ voice }) => voice) }];
        for (const [j, person] of people.entries()) {
            for (const { voice, seconds } of person.slice(lessons)) {
                trials.push({ isOwner: i === j, seconds, isAccepted: Voix.recognize(voice, voices) !== null });
            }
        }
    }
    print(`\nQui parle : ${people.length} personnes, ${lessons} phrases apprises chacune, ressemblance minimale ${Voix.SAME_VOICE}`);
    for (const [label, test] of [['toutes', () => true], ['moins de 2,5 s', (s) => s < 2.5], ['2,5 à 4 s', (s) => s >= 2.5 && s < 4], ['plus de 4 s', (s) => s >= 4]]) {
        const [own, foreign] = [true, false].map((isOwner) => trials.filter((t) => t.isOwner === isOwner && test(t.seconds)));
        print(`  ${label} : bonne voix refusée ${percent(own.filter((t) => !t.isAccepted).length, own.length)} ; autre voix acceptée ${percent(foreign.filter((t) => t.isAccepted).length, foreign.length)}`);
    }
}

// Tout ce qui se mesure, dans l'ordre du compte rendu. Une liste de phrases de plus : une ligne ici suffit.
const PARTS = [
    { key: 'personnes', title: 'Lampes, aspirateur et réveils, dits par de vraies personnes', prepare: preparePeople, tell: tellPeople },
    spoken('demo', 'Ordres de la démo', ORDERS, {
        tell(phrases) {
            report('Ordres de la démo', phrases);
            report('  dont la porte', phrases.filter(({ wanted }) => wanted.startsWith('porte')));
        },
    }),
    spoken('autrement', 'Les mêmes ordres, dits autrement', OTHER_ORDERS),
    spoken('ambiances', 'Lancer une ambiance', AMBIANCE_ORDERS),
    spoken('pieces', 'Les pièces', ROOM_ORDERS),
    spoken('prises', 'Les prises', PLUG_ORDERS),
    spoken('maison', 'Le robot, le départ, le retour et la température', HOUSE_ORDERS),
    spoken('minuteries', 'Les minuteries', TIMER_ORDERS),
    spoken('minuteries-prises', 'Les minuteries des prises', PLUG_TIMER_ORDERS),
    spoken('durees-prises', 'Allumer une prise pour un temps', PLUG_SPAN_ORDERS),
    spoken('questions', 'Les questions', QUESTIONS, {
        tell(phrases) {
            report('Les questions', phrases);
            report('  dont celles qui citent aussi les prises', phrases.filter(({ wanted }) => wanted.includes('+prises')));
        },
    }),
    spoken('prochains', 'Le prochain réveil et le prochain horaire', PLAN_QUESTIONS),
    spoken('alertes', 'Les alertes', ALERT_QUESTIONS),
    spoken('fenetres', 'Une fenêtre restée ouverte', WINDOW_QUESTIONS),
    spoken('fenetre-piece', 'La fenêtre d’une pièce', ROOM_WINDOW_QUESTIONS),
    spoken('fenetre-passe', 'Une fenêtre cette nuit, aujourd’hui ou hier', PAST_WINDOW_QUESTIONS),
    spoken('appareils', 'Le robot et la serrure', DEVICE_QUESTIONS),
    spoken('pourquoi', 'Pourquoi une prise tourne', PLUG_QUESTIONS),
    spoken('air', 'L’air d’une pièce', CLIMATE_QUESTIONS),
    spoken('extremes', 'La pièce la plus chaude, froide ou humide', EXTREME_QUESTIONS),
    spoken('releves', 'La nuit dernière ou aujourd’hui dans une pièce', PAST_QUESTIONS),
    spoken('seuils', 'Trop froid, trop chaud ou trop humide cette nuit, aujourd’hui ou hier', PAST_CHECK_QUESTIONS),
    spoken('journal', 'Ce qui s’est passé', RECAP_QUESTIONS),
    spoken('passages', 'Quelqu’un pendant l’absence', VISIT_QUESTIONS),
    spoken('presence', 'Quelqu’un en ce moment', PRESENCE_QUESTIONS),
    spoken('reveils', 'Les réveils', ALARM_ORDERS),
    spoken('pauses', 'Les pauses des règles', PAUSE_ORDERS),
    spoken('sauts', 'Les horaires sautés ou rétablis', SKIP_ORDERS),
    { key: 'sans-rapport', title: 'Phrases sans rapport, dites par de vraies personnes', prepare: prepareUnrelated, tell: tellUnrelated },
    spoken('pieges', 'Phrases pièges, proches d’un ordre', TRAPS, { times: 1, tell: (phrases) => reportUnwanted('Phrases pièges, proches d’un ordre', phrases) }),
    { key: 'qui-parle', title: 'Reconnaître qui parle', prepare: prepareVoices, tell: tellVoices },
];

// La ligne de commande : { parts, takes (undefined : le nombre de chaque partie), isFresh, isList }. Mal écrite : une erreur, jamais une mesure de tout.
function readArgs(args) {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { neufs: { type: 'boolean' }, fois: { type: 'string' }, liste: { type: 'boolean' } } });
    const unknown = positionals.filter((key) => !PARTS.some((part) => part.key === key));
    if (unknown.length) throw new Error(`Partie inconnue : ${unknown.join(', ')}. Les parties : ${PARTS.map(({ key }) => key).join(', ')}`);
    if (values.fois !== undefined && !/^[1-9]\d?$/.test(values.fois)) throw new Error('--fois : un nombre de 1 à 99');
    const parts = positionals.length ? PARTS.filter(({ key }) => positionals.includes(key)) : PARTS;
    if ((values.neufs || values.fois) && !parts.some(({ list }) => list)) throw new Error('--neufs et --fois : pour les voix de synthèse seulement, pas pour de vraies personnes');
    return { parts, takes: values.fois && Number(values.fois), isFresh: Boolean(values.neufs), isList: Boolean(values.liste) };
}

// Oublie les sons d'une partie : la mesure les redira, autrement (la synthèse tire sa prononciation au sort).
function forgetSounds(parts, takes) {
    for (const { list, times } of parts) {
        for (const { file } of list ? listSynthetic(list, takes ?? times) : []) fs.rmSync(path.join(DATA, file), { force: true });
    }
}

const CODE = ['../src/voix', '../src/helpers', './mesurer-voix.js'].map((file) => path.join(__dirname, file));

async function measure({ parts, takes, isFresh }, ears) {
    const request = { parts: parts.map(({ key }) => key), takes: takes ?? null, isFresh };
    const progress = Reprise.open(DATA, request, Reprise.codeOf(CODE), () => isFresh && forgetSounds(parts, takes));
    if (progress.isResumed) print(`Reprise d'une mesure arrêtée avant la fin : ${progress.size} phrases déjà écoutées`);
    const prepared = [];
    for (const part of parts) prepared.push({ part, phrases: await part.prepare(takes) });
    const heard = prepared.flatMap(({ phrases }) => phrases.filter(({ isWritten }) => !isWritten));
    const { count, pace } = await listenAll(heard, progress, ears);
    print(`${count} phrases écoutées, ${Math.round(pace)} ms par phrase sur deux processus`);
    for (const { part, phrases } of prepared) part.tell(phrases);
    progress.close();
}

async function main() {
    const options = readArgs(process.argv.slice(2));
    if (options.isList) {
        for (const { key, title, list, times } of options.parts) print(`${key.padEnd(18)} ${title}${list ? ` (${listSynthetic(list, options.takes ?? times).length} enregistrements)` : ''}`);
        return;
    }
    if (!new LocalEar().isInstalled()) throw new Error("Modèles absents : npm run voix:installer d'abord");
    await measure(options);
}

if (require.main === module) {
    main().catch((err) => {
        console.error(err.message);
        process.exitCode = 1;
    });
}
module.exports = { ORDERS, OTHER_ORDERS, AMBIANCE_ORDERS, ROOM_ORDERS, PLUG_ORDERS, HOUSE_ORDERS, TIMER_ORDERS, PLUG_TIMER_ORDERS, PLUG_SPAN_ORDERS, QUESTIONS, PLAN_QUESTIONS, ALERT_QUESTIONS, WINDOW_QUESTIONS, ROOM_WINDOW_QUESTIONS, PAST_WINDOW_QUESTIONS, DEVICE_QUESTIONS, PLUG_QUESTIONS, CLIMATE_QUESTIONS, EXTREME_QUESTIONS, PAST_QUESTIONS, PAST_CHECK_QUESTIONS, RECAP_QUESTIONS, VISIT_QUESTIONS, PRESENCE_QUESTIONS, ALARM_ORDERS, PAUSE_ORDERS, SKIP_ORDERS, TRAPS, DEMO, BIG_HOUSE, DATA, PARTS, listenAll, listSynthetic, readSynthetic, readMassive, readArgs, measure, effect, toEffect };
