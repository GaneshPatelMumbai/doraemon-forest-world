import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Deterministic pseudo-random helper
function seededRandom(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export class ForestWorld {
  constructor(scene) {
    this.scene = scene;
    this.worldSize = 360;
    this.waterLevel = -0.45;
    this.colliders = [];      // { x, z, r, height, shrinkable, mesh, shrunk }
    this.anywhereDoors = [];  // { name, pos, targetIdx, mesh }
    this.dorayakis = [];      // { pos, mesh, active, respawnTimer }
    this.crystals = [];       // { pos, mesh, beam, collected, biome }
    this.prefabs = {};

    // Time of day: 0.28 = bright crisp morning/midday
    this.timeOfDay = 0.28;
    this.autoCycleSpeed = 0.0045;

    this._setupSkyAndLighting();
    this._buildTerrainAndWater();
    this._buildAtmosphereParticles();
  }

  // Smooth multi-biome heightfield
  getTerrainHeight(x, z) {
    const distOrigin = Math.hypot(x, z);
    // Keep Central Sanctuary Glade flat and welcoming around (0, 0)
    const gladeFactor = smoothstep(15, 34, distOrigin);

    // Base rolling hills
    let h =
      Math.sin(x * 0.026) * Math.cos(z * 0.026) * 3.4 +
      Math.sin(x * 0.062 + 1.3) * Math.sin(z * 0.055 + 0.7) * 1.45 +
      Math.cos((x + z) * 0.018) * 2.1;

    h *= gladeFactor;

    // Crystal Lake Basin in South-East (+72, +68)
    const distLake = Math.hypot(x - 72, z - 68);
    if (distLake < 44) {
      const lakeDip = 1.0 - smoothstep(14, 44, distLake);
      h = h * (1 - lakeDip) - 2.85 * lakeDip;
    }

    // Ancient Ruin Highlands Plateau in South-West (-82, +80)
    const distRuins = Math.hypot(x + 82, z - 80);
    if (distRuins < 46) {
      const ruinLift = 1.0 - smoothstep(16, 46, distRuins);
      h += 7.5 * ruinLift;
    }

    // Sakura Spirit Overlook in North-East (+80, -78)
    const distSakura = Math.hypot(x - 80, z + 78);
    if (distSakura < 42) {
      const sakuraLift = 1.0 - smoothstep(14, 42, distSakura);
      h += 3.8 * sakuraLift;
    }

    // Natural Valley Rim Mountains around outer perimeter
    if (distOrigin > 142) {
      const rim = smoothstep(142, 182, distOrigin);
      h += rim * 22.0 + Math.sin(x * 0.12) * Math.cos(z * 0.12) * rim * 3.5;
    }

    return h;
  }

  getBiomeAt(x, z) {
    if (Math.hypot(x, z) < 34) return '🌲 Sanctuary Glade';
    if (Math.hypot(x - 72, z - 68) < 48) return '🍄 Starlight Mushroom Lake';
    if (x >= 0 && z < 0) return '🌸 Sakura Spirit Valley';
    if (x < 0 && z < 0) return '🏔️ Whispering Pine Woods';
    if (x < 0 && z >= 0) return '🏛️ Ancient Ruin Highlands';
    return '🌿 Emerald Forest Wilds';
  }

  _setupSkyAndLighting() {
    this.scene.fog = new THREE.FogExp2(0x8fd3f4, 0.0042);

    this.hemiLight = new THREE.HemisphereLight(0xbbe7ff, 0x3b6e38, 0.95);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4d6, 1.85);
    this.sunLight.position.set(65, 95, 45);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 260;
    const d = 95;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Warm sanctuary campfire glow
    this.campfireLight = new THREE.PointLight(0xff7b24, 2.5, 22, 1.5);
    this.campfireLight.position.set(4.5, 1.6, -5.5);
    this.scene.add(this.campfireLight);

    // Stylized Sun / Moon Celestial Disc + Fluffy 3D Clouds
    this.skyGroup = new THREE.Group();
    const sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(9, 20, 20),
      new THREE.MeshBasicMaterial({ color: 0xfff3b0, fog: false })
    );
    this.sunDisc = sunDisc;
    this.skyGroup.add(sunDisc);

    // Drifting low-poly clouds
    this.clouds = [];
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.0,
      flatShading: true,
    });
    const rng = seededRandom(2026);
    for (let i = 0; i < 22; i++) {
      const cg = new THREE.Group();
      const puffs = 3 + Math.floor(rng() * 3);
      for (let p = 0; p < puffs; p++) {
        const m = new THREE.Mesh(new THREE.DodecahedronGeometry(4.5 + rng() * 3.5, 1), cloudMat);
        m.position.set((p - 1.2) * 4.5, rng() * 1.5, (rng() - 0.5) * 3.2);
        m.scale.set(1.3, 0.58, 1.0);
        cg.add(m);
      }
      cg.position.set((rng() - 0.5) * 320, 48 + rng() * 26, (rng() - 0.5) * 320);
      this.skyGroup.add(cg);
      this.clouds.push({ mesh: cg, speed: 1.2 + rng() * 1.8 });
    }
    this.scene.add(this.skyGroup);
  }

  _buildTerrainAndWater() {
    const segs = 148;
    const geo = new THREE.PlaneGeometry(this.worldSize, this.worldSize, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = this.getTerrainHeight(x, z);
      pos.setY(i, y);

      // Biome-aware vertex coloring
      if (y < this.waterLevel + 0.55) {
        c.setRGB(0.82, 0.75, 0.55); // Sandy lake shore
      } else if (Math.hypot(x, z) < 18) {
        c.setRGB(0.32, 0.68, 0.28); // Bright Sanctuary meadow
      } else if (x > 15 && z < -15) {
        c.setRGB(0.38, 0.66, 0.34); // Sakura spring grass
      } else if (x < -15 && z < -15) {
        c.setRGB(0.18, 0.48, 0.24); // Deep pine moss
      } else if (x < -25 && z > 25 && y > 4.5) {
        c.setRGB(0.45, 0.56, 0.32); // Highland stone-grass
      } else if (y > 12.0) {
        c.setRGB(0.46, 0.48, 0.50); // Mountain granite rim
      } else {
        c.setRGB(0.25, 0.60, 0.26); // Lush emerald woodland
      }
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.02,
    });
    this.terrainMesh = new THREE.Mesh(geo, terrainMat);
    this.terrainMesh.receiveShadow = true;
    this.scene.add(this.terrainMesh);

    // Shimmering Crystal Lake Water Plane
    const waterGeo = new THREE.CircleGeometry(46, 48);
    waterGeo.rotateX(-Math.PI / 2);
    this.waterMat = new THREE.MeshStandardMaterial({
      color: 0x1cc8e8,
      transparent: true,
      opacity: 0.76,
      roughness: 0.12,
      metalness: 0.35,
    });
    this.waterMesh = new THREE.Mesh(waterGeo, this.waterMat);
    this.waterMesh.position.set(72, this.waterLevel, 68);
    this.waterMesh.receiveShadow = true;
    this.scene.add(this.waterMesh);
  }

  _buildAtmosphereParticles() {
    const count = 320;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const rng = seededRandom(777);
    const c = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const x = (rng() - 0.5) * 260;
      const z = (rng() - 0.5) * 260;
      const y = this.getTerrainHeight(x, z) + 1.2 + rng() * 11;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;

      // Pink sakura petals in NE, glowing fireflies elsewhere
      if (x > 0 && z < 0) {
        c.setHex(0xffb3d1);
      } else {
        c.setHex(rng() > 0.4 ? 0x9ef0ff : 0xffe875);
      }
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const pMat = new THREE.PointsMaterial({
      size: 0.42,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
    });
    this.ambientParticles = new THREE.Points(pGeo, pMat);
    this.scene.add(this.ambientParticles);
  }

  async loadForestGLB(onProgress) {
    const loader = new GLTFLoader();
    const gltf = await new Promise((resolve, reject) => {
      loader.load('./models/forest_scene.glb', resolve, onProgress, reject);
    });

    const root = gltf.scene;
    root.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });

    // 1. Extract Named Prefabs from ForestKit_Prefabs
    const prefabGroup = root.getObjectByName('ForestKit_Prefabs');
    if (prefabGroup) {
      prefabGroup.children.forEach((node) => {
        this.prefabs[node.name] = node;
      });
    }

    // 2. Import the Pre-Authored Sanctuary Glade Directly into the World Center!
    const sanctuaryGlade = root.getObjectByName('Forest_SanctuaryGlade');
    if (sanctuaryGlade) {
      sanctuaryGlade.children.forEach((landmark) => {
        const y = this.getTerrainHeight(landmark.position.x, landmark.position.z);
        landmark.position.y += y;
      });
      this.scene.add(sanctuaryGlade);
      // Add subtle colliders for Sanctuary pillars & hero trees
      this.colliders.push(
        { x: -7.5, z: -11.0, r: 0.85, height: 4.0, shrinkable: false },
        { x: 7.5, z: -11.0, r: 0.85, height: 4.0, shrinkable: false },
        { x: -9.5, z: -4.0, r: 0.8, height: 6.0, shrinkable: false },
        { x: 10.5, z: -3.0, r: 0.8, height: 6.0, shrinkable: false }
      );
    }

    // 3. Populate the Open-World Forest Biomes using Imported GLB Prefabs!
    this._scatterOpenWorldForest();
    this._placeAnywhereDoors();
    this._placeCrystalsAndDorayaki();
  }

  _clonePrefab(name) {
    const src = this.prefabs[name];
    if (!src) return new THREE.Group();
    return src.clone(true);
  }

  _scatterOpenWorldForest() {
    const rng = seededRandom(4242);

    // Scatter 175 Trees across the 4 Biomes
    for (let i = 0; i < 175; i++) {
      const x = (rng() - 0.5) * 305;
      const z = (rng() - 0.5) * 305;
      const distCenter = Math.hypot(x, z);
      if (distCenter < 20) continue; // Keep spawn clearing open
      const y = this.getTerrainHeight(x, z);
      if (y < this.waterLevel + 0.6) continue; // Don't place trees underwater
      if (Math.hypot(x + 82, z - 80) < 16) continue; // Keep Ruin Summit clear

      let prefabName = 'Prefab_OakTree';
      if (x < -10 && z < -10) {
        prefabName = rng() < 0.78 ? 'Prefab_PineTree' : 'Prefab_OakTree';
      } else if (x > 10 && z < -10) {
        prefabName = rng() < 0.72 ? 'Prefab_SakuraTree' : 'Prefab_OakTree';
      } else if (y > 6.5) {
        prefabName = 'Prefab_PineTree';
      } else {
        const rPick = rng();
        prefabName = rPick < 0.45 ? 'Prefab_OakTree' : rPick < 0.82 ? 'Prefab_PineTree' : 'Prefab_SakuraTree';
      }

      const tree = this._clonePrefab(prefabName);
      const scale = 0.82 + rng() * 0.58;
      tree.position.set(x, y - 0.12, z);
      tree.rotation.y = rng() * Math.PI * 2;
      tree.scale.setScalar(scale);
      this.scene.add(tree);

      this.colliders.push({
        x,
        z,
        r: 0.55 * scale,
        height: 6.5 * scale,
        shrinkable: false,
        mesh: tree,
      });
    }

    // Scatter 55 Mossy Boulders (Shrinkable with Doraemon's Small Light!)
    for (let i = 0; i < 55; i++) {
      const x = (rng() - 0.5) * 290;
      const z = (rng() - 0.5) * 290;
      if (Math.hypot(x, z) < 16) continue;
      const y = this.getTerrainHeight(x, z);
      if (y < this.waterLevel + 0.2) continue;

      const rock = this._clonePrefab('Prefab_Boulder');
      const scale = 0.75 + rng() * 1.15;
      rock.position.set(x, y - 0.18, z);
      rock.rotation.y = rng() * Math.PI * 2;
      rock.scale.setScalar(scale);
      this.scene.add(rock);

      this.colliders.push({
        x,
        z,
        r: 1.35 * scale,
        baseR: 1.35 * scale,
        baseScale: scale,
        height: 1.8 * scale,
        shrinkable: true,
        shrunk: false,
        shrinkAmount: 0,
        mesh: rock,
      });
    }

    // Scatter 80 Glowing Mushrooms & Berry Bushes
    for (let i = 0; i < 80; i++) {
      const x = (rng() - 0.5) * 290;
      const z = (rng() - 0.5) * 290;
      if (Math.hypot(x, z) < 10) continue;
      const y = this.getTerrainHeight(x, z);
      if (y < this.waterLevel + 0.3) continue;

      const nearLake = Math.hypot(x - 72, z - 68) < 55;
      const propName = nearLake || rng() < 0.48 ? 'Prefab_MushroomCluster' : 'Prefab_BerryBush';
      const prop = this._clonePrefab(propName);
      const scale = 0.8 + rng() * 0.7;
      prop.position.set(x, y - 0.05, z);
      prop.rotation.y = rng() * Math.PI * 2;
      prop.scale.setScalar(scale);
      this.scene.add(prop);
    }

    // Ancient Ruin Highland Pillars & Secondary Torii Shrines
    const ruinSpots = [
      [-74, 74], [-90, 74], [-90, 88], [-74, 88],
      [86, -84], [-86, -84]
    ];
    for (const [rx, rz] of ruinSpots) {
      const p = this._clonePrefab('Prefab_RuinsPillar');
      p.position.set(rx, this.getTerrainHeight(rx, rz) - 0.1, rz);
      this.scene.add(p);
      this.colliders.push({ x: rx, z: rz, r: 0.75, height: 4.0, shrinkable: false });
    }

    // Sakura Spirit Shrine Torii
    const sakuraTorii = this._clonePrefab('Prefab_ToriiGate');
    sakuraTorii.position.set(76, this.getTerrainHeight(76, -72) - 0.05, -72);
    sakuraTorii.rotation.y = -Math.PI * 0.25;
    this.scene.add(sakuraTorii);
  }

  _placeAnywhereDoors() {
    const doorLocations = [
      { name: 'Sanctuary Hub', x: -8, z: 6, rotY: 0.4 },
      { name: 'Sakura Spirit Shrine', x: 80, z: -78, rotY: -0.7 },
      { name: 'Starlight Lake Shore', x: 42, z: 48, rotY: 2.2 },
      { name: 'Ancient Ruin Summit', x: -82, z: 80, rotY: 0.8 },
      { name: 'Whispering Pine Ridge', x: -78, z: -76, rotY: -2.3 },
    ];

    doorLocations.forEach((loc, idx) => {
      const door = this._clonePrefab('Prefab_AnywhereDoor');
      const y = this.getTerrainHeight(loc.x, loc.z);
      door.position.set(loc.x, y, loc.z);
      door.rotation.y = loc.rotY;
      this.scene.add(door);

      this.anywhereDoors.push({
        name: loc.name,
        pos: new THREE.Vector3(loc.x, y, loc.z),
        targetIdx: (idx + 1) % doorLocations.length,
        mesh: door,
      });
    });
  }

  _placeCrystalsAndDorayaki() {
    // 6 Lost 22nd-Century Time Crystals across scenic landmarks
    const crystalCoords = [
      { x: 0, z: -26, biome: 'Sanctuary North Shrine' },
      { x: 84, z: -82, biome: 'Sakura Spirit Valley' },
      { x: -82, z: -80, biome: 'Whispering Pine Woods' },
      { x: 98, z: 54, biome: 'Starlight Mushroom Cove' },
      { x: -82, z: 84, biome: 'Ancient Ruin Highlands' },
      { x: -18, z: 108, biome: 'Southern Wildwood Ridge' },
    ];

    const beamGeo = new THREE.CylinderGeometry(0.18, 0.55, 36, 12, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x38e8ff,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    for (const cData of crystalCoords) {
      const y = this.getTerrainHeight(cData.x, cData.z);
      const mesh = this._clonePrefab('Prefab_TimeCrystal');
      mesh.position.set(cData.x, y + 0.8, cData.z);
      mesh.scale.setScalar(1.3);
      this.scene.add(mesh);

      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.set(cData.x, y + 18, cData.z);
      this.scene.add(beam);

      this.crystals.push({
        pos: new THREE.Vector3(cData.x, y + 1.2, cData.z),
        baseY: y + 0.8,
        mesh,
        beam,
        collected: false,
        biome: cData.biome,
      });
    }

    // 18 Delicious Dorayaki Pickups scattered along trails
    const rng = seededRandom(9001);
    for (let i = 0; i < 18; i++) {
      const angle = (i / 18) * Math.PI * 2 + rng() * 0.3;
      const dist = i < 4 ? 14 + rng() * 12 : 32 + rng() * 96;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;
      const y = Math.max(this.waterLevel + 0.8, this.getTerrainHeight(x, z));
      this.spawnDorayakiAt(x, y, z);
    }
  }

  spawnDorayakiAt(x, y, z) {
    const mesh = this._clonePrefab('Prefab_Dorayaki');
    mesh.position.set(x, y + 0.55, z);
    mesh.scale.setScalar(1.15);
    this.scene.add(mesh);
    this.dorayakis.push({
      pos: new THREE.Vector3(x, y + 0.65, z),
      baseY: y + 0.55,
      mesh,
      active: true,
    });
  }

  advanceTimeOfDay(amount = 0.22) {
    this.timeOfDay = (this.timeOfDay + amount) % 1.0;
  }

  getTimePhaseLabel() {
    const t = this.timeOfDay;
    if (t >= 0.2 && t < 0.52) return '☀️ Sunny Day';
    if (t >= 0.52 && t < 0.70) return '🌅 Golden Sunset';
    if (t >= 0.70 || t < 0.08) return '🌙 Starlight Night';
    return '🌄 Dawn Mist';
  }

  update(dt, elapsed, playerPos) {
    this.timeOfDay = (this.timeOfDay + dt * this.autoCycleSpeed) % 1.0;

    // Celestial sun arc & atmospheric color transitions
    const sunAngle = this.timeOfDay * Math.PI * 2 - Math.PI * 0.5;
    const sunElev = Math.sin(sunAngle); // +1 noon, -1 midnight
    const sunHoriz = Math.cos(sunAngle);

    this.sunDisc.position.set(
      playerPos.x + sunHoriz * 160,
      Math.max(12, sunElev * 135 + 25),
      playerPos.z + 55
    );

    // Follow player with shadow frustum for crisp nearby shadows everywhere in open world
    this.sunLight.position.set(
      playerPos.x + sunHoriz * 75 + 25,
      Math.max(28, Math.abs(sunElev) * 85 + 24),
      playerPos.z + 45
    );
    this.sunLight.target.position.copy(playerPos);
    this.sunLight.target.updateMatrixWorld();

    // Smooth Sky / Fog / Light interpolation between Day, Sunset, and Night
    const skyColor = new THREE.Color();
    if (sunElev > 0.25) {
      skyColor.setHex(0x7ccbf2);
      this.sunLight.color.setHex(0xfff5dc);
      this.sunLight.intensity = 1.85;
      this.hemiLight.intensity = 0.95;
      this.sunDisc.material.color.setHex(0xfff3b0);
    } else if (sunElev > -0.12) {
      const k = (sunElev + 0.12) / 0.37;
      skyColor.lerpColors(new THREE.Color(0xf27a54), new THREE.Color(0x7ccbf2), k);
      this.sunLight.color.setHex(0xff9e5e);
      this.sunLight.intensity = 0.9 + k * 0.9;
      this.hemiLight.intensity = 0.65 + k * 0.3;
      this.sunDisc.material.color.setHex(0xffb76b);
    } else {
      skyColor.setHex(0x0b1933);
      this.sunLight.color.setHex(0x6ea8ff);
      this.sunLight.intensity = 0.65;
      this.hemiLight.intensity = 0.48;
      this.sunDisc.material.color.setHex(0xdbeafe);
    }

    this.scene.background = skyColor;
    this.scene.fog.color.copy(skyColor);

    // Campfire warm flicker
    this.campfireLight.intensity = 2.2 + Math.sin(elapsed * 13.0) * 0.35 + Math.cos(elapsed * 23.0) * 0.2;

    // Gentle lake wave shimmer
    this.waterMesh.position.y = this.waterLevel + Math.sin(elapsed * 1.8) * 0.06;

    // Drift clouds
    for (const cl of this.clouds) {
      cl.mesh.position.x += cl.speed * dt;
      if (cl.mesh.position.x > 180) cl.mesh.position.x = -180;
    }

    // Float & spin Time Crystals + Dorayaki snacks
    for (const cr of this.crystals) {
      if (!cr.collected) {
        cr.mesh.rotation.y += dt * 1.6;
        cr.mesh.position.y = cr.baseY + Math.sin(elapsed * 2.6 + cr.pos.x) * 0.32;
      }
    }

    for (const dy of this.dorayakis) {
      if (dy.active) {
        dy.mesh.rotation.y += dt * 2.1;
        dy.mesh.position.y = dy.baseY + Math.sin(elapsed * 3.1 + dy.pos.z) * 0.18;
      }
    }

    // Gentle floating Sakura petals & forest fireflies
    const pAttr = this.ambientParticles.geometry.attributes.position;
    for (let i = 0; i < pAttr.count; i++) {
      let py = pAttr.getY(i) - dt * 0.45 + Math.sin(elapsed * 1.5 + i) * 0.008;
      const px = pAttr.getX(i) + Math.sin(elapsed * 0.7 + i) * dt * 0.4;
      const ground = this.getTerrainHeight(px, pAttr.getZ(i));
      if (py < ground + 0.5) py = ground + 10.5;
      pAttr.setX(i, px);
      pAttr.setY(i, py);
    }
    pAttr.needsUpdate = true;
  }
}
