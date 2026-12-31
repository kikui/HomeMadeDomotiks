// Ce que la maison relit en base au démarrage, et ce qu'elle fait seule chaque seconde. Ici et pas dans server.js : la semaine
// simulée (test/maison-simulee.js) fait vivre exactement la même liste.
const Absence = require('./models/absence.model');
const Air = require('./models/air.model');
const Alerte = require('./models/alerte.model');
const Appareil = require('./models/appareil.model');
const Carte = require('./models/carte.model');
const Horaire = require('./models/horaire.model');
const Marche = require('./models/marche.model');
const Minuterie = require('./models/minuterie.model');
const Oubli = require('./models/oubli.model');
const Passage = require('./models/passage.model');
const Pause = require('./models/pause.model');
const Porte = require('./models/porte.model');
const Regle = require('./models/regle.model');
const Reveil = require('./models/reveil.model');
const User = require('./models/user.model');

exports.load = () => Promise.all([Absence, Regle, Air, Porte, Horaire, Reveil, Minuterie, Pause, Alerte, Carte, Appareil, Oubli, Passage, Marche, User].map((model) => model.load()));

// Absence.handBack après les horaires et avant les réveils : une lampe oubliée ne doit ni reprendre ce qu'une ambiance vient d'allumer, ni passer pour
// « déjà allumée » et faire manquer un réveil. Oubli.run juste après Air.run, qui lui dit quelles prises tournent.
exports.RUNS = [Porte.run, Horaire.run, Absence.handBack, Reveil.run, Minuterie.run, Pause.run, Regle.followPauses, Alerte.run, Carte.run, Appareil.run, () => Air.run(Absence.isActive()), Oubli.run, Passage.run];
