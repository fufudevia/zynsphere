<div align="center">

<img src="public/favicon.svg" alt="ZynSphere Logo" width="80" height="80" />

# ZynSphere

**Un gestionnaire de PDF professionnel et open-source, sous forme d'application desktop native.**

Traitez, convertissez, sécurisez et annotez vos documents PDF — entièrement en local, sans aucune donnée envoyée en ligne.

[![Licence: MIT](https://img.shields.io/badge/Licence-MIT-blue.svg)](LICENSE)
[![Tauri](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri)](https://tauri.app)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)](https://react.dev)
[![Rust](https://img.shields.io/badge/Rust-1.77%2B-CE422B?logo=rust)](https://www.rust-lang.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript)](https://www.typescriptlang.org)

</div>

---

## Présentation

ZynSphere est une application desktop pour travailler avec des fichiers PDF. Elle embarque plus de 25 outils couvrant tous les besoins courants, propulsés par un backend Rust pour des performances natives et un frontend React pour une expérience fluide. Aucun cloud, aucun abonnement, aucune donnée ne quitte votre machine.

---

## Fonctionnalités

### Assemblage
- **Fusionner** — Combiner plusieurs PDFs et images (JPG, PNG, BMP, TIFF, GIF) en un seul document avec sélection de pages personnalisée

### Gestion des pages
- **Diviser** — Découper un PDF en fichiers d'une seule page
- **Extraire** — Exporter une plage de pages dans un nouveau document
- **Supprimer des pages** — Retirer les pages indésirables
- **Pivoter** — Faire pivoter des pages de 90°, 180° ou 270°

### Conversion
- **Images → PDF** — Convertir des fichiers image en un PDF multipages
- **PDF → Images** — Exporter les pages en PNG, JPEG ou WebP (72–600 DPI, qualité réglable)
- **Office → PDF** — Convertir TXT, DOCX, ODT, XLSX, PPTX via LibreOffice
- **PDF → Office** — Reconvertir un PDF en format Office éditable
- **HTML → PDF** — Convertir des fichiers HTML locaux en PDF

### Optimisation
- **Compresser** — Réduire la taille du fichier avec trois niveaux d'intensité et affichage du taux de compression
- **Renommer** — Renommer un fichier sur place sans le convertir

### Sécurité
- **Protéger** — Chiffrer avec un mot de passe (natif, sans outil externe)
- **Déverrouiller** — Supprimer la protection par mot de passe (natif, sans outil externe)

### Annotation
- **Filigrane** — Ajouter un texte en filigrane avec taille, couleur, rotation et opacité configurables
- **Numérotation** — Ajouter des numéros de page avec position, préfixe et valeur de départ personnalisables

### Formulaires
- **Remplir** — Compléter les champs texte, cases à cocher et listes déroulantes
- **Caviarder** — Masquer définitivement des zones sensibles avec des rectangles opaques

### Utilitaires
- **Réparer** — Tenter de restaurer des fichiers PDF corrompus
- **Aplatir** — Supprimer les champs interactifs pour empêcher toute modification ultérieure
- **Comparer** — Comparer deux PDFs côte à côte avec un diff ligne par ligne

### Signature
- **Signer** — Dessiner une signature à la souris et la placer sur n'importe quelle page

### Métadonnées
- **Modifier** — Changer le titre, l'auteur, le sujet et le créateur
- **Effacer** — Supprimer toutes les métadonnées, y compris les flux XMP

---

## Stack technique

| Couche | Technologie |
|---|---|
| Framework desktop | Tauri 2 |
| Frontend | React 19, TypeScript 6, Vite 8 |
| Style | Tailwind CSS 4, Radix UI, Framer Motion |
| État | Zustand 5 |
| Rendu PDF | PDF.js 5 |
| Traitement PDF | lopdf 0.40, printpdf 0.9 (Rust) |
| Traitement image | image 0.25 (Rust) |
| Runtime async | Tokio 1 (Rust) |
| Notifications | tauri-plugin-notification |
| Drag & drop | dnd-kit 6 |

---

## Prérequis

- [Node.js](https://nodejs.org) 18+
- [Rust](https://www.rust-lang.org/tools/install) 1.77+
- [Prérequis Tauri CLI](https://tauri.app/start/prerequisites/) selon votre plateforme
- _(Optionnel)_ [LibreOffice](https://www.libreoffice.org) pour les conversions Office ↔ PDF

---

## Démarrage rapide

```bash
# Cloner le dépôt
git clone https://github.com/VOTRE_PSEUDO/zynsphere.git
cd zynsphere

# Installer les dépendances frontend
npm install

# Lancer l'application en mode développement
npm run tauri dev
```

### Build de production

```bash
npm run tauri build
```

Génère un installeur MSI/NSIS sous Windows, un `.dmg` sous macOS et un `.deb`/`.AppImage` sous Linux, dans `src-tauri/target/release/bundle/`.

---

## Structure du projet

```
zynsphere/
├── src/                    # Frontend React
│   ├── features/           # Modules fonctionnels (fichiers, prévisualisation, outils, topbar)
│   ├── components/         # Composants UI réutilisables
│   ├── store/              # État Zustand (fichiers, app, preview, thème, ui)
│   ├── lib/                # Utilitaires (pdf-bridge, drag-drop, notifications)
│   └── App.tsx             # Layout racine (sidebar + visionneuse + panneau d'outils)
├── src-tauri/              # Backend Rust
│   ├── src/
│   │   └── commands/       # Commandes Tauri (26 opérations PDF + 6 fichiers)
│   ├── icons/              # Icônes de l'app (toutes plateformes)
│   └── tauri.conf.json     # Configuration de l'application
├── public/                 # Assets statiques (icônes SVG)
└── index.html              # Point d'entrée HTML
```

---

## Contribuer

Les contributions sont les bienvenues. Pour participer :

1. Forkez le dépôt
2. Créez une branche (`git checkout -b feat/ma-fonctionnalite`)
3. Committez vos modifications (`git commit -m "feat: ajouter ma fonctionnalité"`)
4. Poussez la branche (`git push origin feat/ma-fonctionnalite`)
5. Ouvrez une Pull Request

Assurez-vous que le code compile (`cargo check`) et que le frontend se build (`npm run build`) avant de soumettre.

---

## Licence

Ce projet est distribué sous licence [MIT](LICENSE).

---

<div align="center">
Construit avec Tauri, React et Rust.
</div>
