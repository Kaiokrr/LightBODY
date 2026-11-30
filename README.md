# lightBODY

Petite web app (PWA) pour perdre du body fat : suivi des calories et des protéines, scan de codes-barres et estimation du % de gras.

## Fonctionnalités

- **Scan de codes-barres** en direct avec la caméra. Les produits viennent d'[Open Food Facts](https://world.openfoodfacts.org) ; un produit inconnu est saisi une fois puis mémorisé.
- **Recherche** d'aliments par nom, et **saisie manuelle** pour les plats maison.
- **Cibles automatiques** : calories (Mifflin-St Jeor × activité − déficit selon le rythme choisi) et protéines (2,2 g/kg de masse maigre).
- **% de gras** estimé par la méthode US Navy (taille, cou, et hanches pour les femmes), avec le **poids cible** pour le % visé et une durée estimée.
- **Courbes** du poids (moyenne glissante 7 jours) et du tour de taille.
- Favoris, récents, historique, et navigation entre les jours.
- Export et import d'une sauvegarde JSON. Les données restent sur l'appareil (localStorage).
- Installable sur l'écran d'accueil, fonctionne hors ligne (sauf la recherche Open Food Facts).

## Mise en ligne (GitHub Pages)

Le workflow `.github/workflows/pages.yml` génère les icônes PNG à partir de `icon.svg` et déploie le site à chaque push sur `main`.

1. **Settings → Pages → Source : GitHub Actions** (une seule fois).
2. L'app est disponible sur `https://kaiokrr.github.io/lightBODY/`.

## Crédits

- Lecture des codes-barres : [html5-qrcode](https://github.com/mebjas/html5-qrcode) v2.3.8 (Apache-2.0), chargé depuis jsDelivr.
- Données produits : Open Food Facts (ODbL).
