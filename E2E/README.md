# Essais de bout en bout

Un vrai navigateur (Chromium, piloté par Playwright) se sert de « Maison » comme une personne, en largeur téléphone (390 px) puis ordinateur (1280 px) : allumer une lampe, lancer une ambiance, la laisser partir seule à l'heure réglée, la sauter un soir, suivre le coucher du soleil, se réveiller en lumière, partir en mode absence, ouvrir la porte, la verrouiller par une ambiance, parler à la maison depuis plusieurs pages, allumer toute une pièce en y entrant, lire le journal, être prévenu d'une pièce trop chaude ou trop humide, d'une carte débranchée, d'un robot bloqué ou d'une serrure muette, créer puis supprimer un compte, changer son mot de passe, enregistrer les réglages dans un fichier puis les remettre. Il faut Node 26 ou plus.

## Lancer

```sh
cd E2E && npm test
```

Cette commande installe ce qui manque (paquets de l'API, du back-office et des essais, Chromium), construit le back-office et lance les essais : deux minutes environ, quelques-unes la première fois. Sous Linux, si des bibliothèques manquent à Chromium : `npx playwright install-deps chromium` (en administrateur).

```sh
npm test -- porte                       # un seul fichier
npm test -- --project=téléphone         # une seule largeur
npm run essais                          # sans reconstruire le back-office
```

Après un échec, `resultats/echecs` garde une capture d'écran et le film des gestes (`npx playwright show-trace …`, la commande exacte est affichée).

## Ce qui est vrai, ce qui est simulé

Chaque essai a sa propre maison, jetable : l'API de démo avec sa base et sa carte simulée, et le back-office construit, à la même adresse. Il y est toujours 14 h passées : personne au salon, donc aucune lampe qui s'allume seule. Le soleil s'y couche vers 18 h.

Le micro et le téléphone sont simulés, et l'écoute aussi : l'enregistrement part bien du navigateur à l'API, mais les mots et la voix reconnus sont donnés par l'essai. Les vrais modèles se mesurent à part (`npm run voix:mesurer`, dans `API`).
