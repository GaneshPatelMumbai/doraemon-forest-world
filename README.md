# Doraemon: 3D Forest Odyssey

A 3D open-world forest exploration & survival action game starring **Explorer Doraemon**, built with **Three.js** and spec-compliant **Khronos glTF 2.0 (`.glb`)** 3D assets.

## Features
- **Imported glTF 2.0 3D Models (`public/models/*.glb`)**:
  - `forest_scene.glb` — Pre-authored Sanctuary Torii Glade + 12 modular 3D nature prefabs (Pine Trees, Broadleaf Oaks, Sakura Blossom Trees, Mossy Boulders, Bioluminescent Mushrooms, Ancient Pillars, Anywhere Doors, Dorayaki, and Time Crystals). Can also be opened and customized directly in **Blender** using `tools/blender_customize_forest.py`.
  - `doraemon.glb` — Articulated 12-node 3D Explorer Doraemon featuring his iconicSuzu Bell, 4D Pocket, Crimson Explorer Cape, Aviator Goggles, pop-out **Take-Copter**, **Air Cannon**, and **Small Light**.
  - `enemies.glb` — Articulated 3D forest creatures (**Shadow Boars**, **Moss Golems**, and **Mecha-Wasps**) plus the **Ancient Titan Golem** boss.
- **4D Pocket Survival & Combat Gadgets**:
  - **Air Cannon (`1` / Left-Click)**: Fires expanding compressed-air shockwave rings with AoE knockback.
  - **Small Light (`2` / Hold Right-Click)**: Projects a golden shrink beam that shrinks giant monsters (taking **2.2x Mini-Crit damage**!) and shrinks giant forest boulders out of your path.
  - **4D Barrier Ball (`3` / `Q`)**: Deploys an invulnerable 360° forcefield dome + radial knockback pulse.
  - **Take-Copter (`F` / Mid-Air `Space`)**: Pops out Doraemon's head propeller for full 3D flight above the forest canopy.
  - **Anywhere Doors (`E`) & Dorayaki (`R`)**: Warp across 4 forest biomes and snack on Dorayaki to restore HP & 4D Energy.

## Quick Start
```powershell
npm install
npm run dev
```
To regenerate or customize the `.glb` 3D models:
```powershell
npm run generate-assets
```
