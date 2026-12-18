import * as THREE from 'three';
import { SoundEngine } from './audio.js';
import { ForestWorld } from './world.js';
import { DoraemonPlayer } from './player.js';
import { EnemyManager } from './enemies.js';

// ---------------------------------------------------------------------------
// Core Engine & Scene Initialization
// ---------------------------------------------------------------------------
const container = document.getElementById('game-container');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.15, 520);

const audio = new SoundEngine();
const world = new ForestWorld(scene);
const player = new DoraemonPlayer(scene, world, audio);
const enemyMgr = new EnemyManager(scene, world, audio);

// ---------------------------------------------------------------------------
// Input & Camera Orbit State
// ---------------------------------------------------------------------------
const input = {
  keys: {},
  mouseDownLeft: false,
  mouseDownRight: false,
};

let gameStarted = false;
let camYaw = Math.PI; // Facing -Z (toward Sanctuary Torii Gate)
let camPitch = -0.14;
let camDistance = 7.4;
let nearestDoor = null;

// ---------------------------------------------------------------------------
// Projectiles & 3D Particle Burst System
// ---------------------------------------------------------------------------
const airRings = [];
const particles = [];

const ringOuterGeo = new THREE.TorusGeometry(0.42, 0.095, 10, 24);
const ringOuterMat = new THREE.MeshBasicMaterial({
  color: 0x66f2ff,
  transparent: true,
  opacity: 0.88,
});
const ringCoreGeo = new THREE.SphereGeometry(0.22, 12, 12);
const ringCoreMat = new THREE.MeshBasicMaterial({
  color: 0xffffff,
  transparent: true,
  opacity: 0.9,
});
const particleGeo = new THREE.OctahedronGeometry(0.14, 0);

function spawnParticles(origin, colorHex, count = 14, speed = 6.0) {
  const mat = new THREE.MeshBasicMaterial({ color: colorHex });
  for (let i = 0; i < count; i++) {
    const m = new THREE.Mesh(particleGeo, mat);
    m.position.copy(origin);
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const spd = (0.35 + Math.random() * 0.75) * speed;
    const vel = new THREE.Vector3(
      Math.sin(phi) * Math.cos(theta) * spd,
      Math.abs(Math.cos(phi)) * spd + 1.5,
      Math.sin(phi) * Math.sin(theta) * spd
    );
    scene.add(m);
    particles.push({ mesh: m, vel, life: 0.45 + Math.random() * 0.35, maxLife: 0.75 });
  }
}

// Floating 3D-to-2D Combat / Pickup Text
const floatingLayer = document.getElementById('floating-labels');
function spawnFloatingText(worldPos, text, color = '#ffffff') {
  const proj = worldPos.clone().project(camera);
  if (proj.z > 1) return;
  const x = (proj.x * 0.5 + 0.5) * window.innerWidth;
  const y = (-proj.y * 0.5 + 0.5) * window.innerHeight;
  const el = document.createElement('div');
  el.className = 'float-tag';
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.color = color;
  el.textContent = text;
  floatingLayer.appendChild(el);
  setTimeout(() => el.remove(), 960);
}

// Toast Notifications
const toastEl = document.getElementById('toast-banner');
let toastTimeout = null;
function showToast(msg, duration = 3600) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  if (toastTimeout) clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toastEl.classList.add('hidden'), duration);
}

// ---------------------------------------------------------------------------
// Air Cannon Firing Logic
// ---------------------------------------------------------------------------
function getCameraAimRay() {
  const dir = new THREE.Vector3(
    Math.sin(camYaw) * Math.cos(camPitch),
    Math.sin(camPitch),
    Math.cos(camYaw) * Math.cos(camPitch)
  ).normalize();
  return dir;
}

function fireAirCannon() {
  if (player.fireCooldown > 0) return;
  if (player.energy < 6.5) {
    showToast('⚡ Low 4D Energy! Press [R] to eat Dorayaki or rest briefly.');
    return;
  }

  player.energy -= 6.5;
  player.fireCooldown = 0.27;
  player.recoilTimer = 0.22;
  player.heading = camYaw;
  audio.playAirCannon();

  const aimDir = getCameraAimRay();
  // Converge muzzle shot toward camera reticle target point 28m ahead
  const camTarget = camera.position.clone().addScaledVector(aimDir, 30.0);
  const muzzle = player.getMuzzleWorldPos(true);
  const shotDir = camTarget.sub(muzzle).normalize();

  const ringGroup = new THREE.Group();
  const ring = new THREE.Mesh(ringOuterGeo, ringOuterMat);
  const core = new THREE.Mesh(ringCoreGeo, ringCoreMat);
  ringGroup.add(ring, core);
  ringGroup.position.copy(muzzle);
  ringGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), shotDir);
  scene.add(ringGroup);

  airRings.push({
    mesh: ringGroup,
    vel: shotDir.multiplyScalar(44.0),
    life: 1.45,
    age: 0,
  });
}

// ---------------------------------------------------------------------------
// Event Listeners
// ---------------------------------------------------------------------------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

window.addEventListener('keydown', (e) => {
  input.keys[e.code] = true;
  if (!gameStarted) return;

  if (e.code === 'Digit1') {
    player.selectSlot(1);
    syncHotbarUI();
  } else if (e.code === 'Digit2') {
    player.selectSlot(2);
    syncHotbarUI();
  } else if (e.code === 'Digit3' || e.code === 'KeyQ') {
    if (player.activateBarrier(enemyMgr.enemies, spawnParticles, spawnFloatingText)) {
      showToast('🛡️ 4D Barrier Ball Activated! Invulnerable + Shockwave!');
    }
  } else if (e.code === 'Digit4' || e.code === 'KeyF') {
    const flying = player.toggleTakeCopter();
    syncHotbarUI();
    showToast(flying ? '🚁 Take-Copter Engaged! [Space] Climb · [C] Dive' : '👟 Landed — Walk Mode');
  } else if (e.code === 'Space') {
    if (!e.repeat) {
      player.jumpOrAscend();
      syncHotbarUI();
    }
  } else if (e.code === 'KeyR') {
    if (!player.eatDorayaki(spawnParticles, spawnFloatingText)) {
      if (player.dorayaki <= 0) showToast('🥞 Out of Dorayaki! Find more in shrines or defeat monsters!');
      else showToast('✨ HP & 4D Energy already full!');
    }
  } else if (e.code === 'KeyE') {
    if (nearestDoor) {
      const dest = world.anywhereDoors[nearestDoor.targetIdx];
      spawnParticles(player.position.clone().add(new THREE.Vector3(0, 1, 0)), 0xff5ca8, 28, 7.5);
      player.position.set(dest.pos.x + 1.8, dest.pos.y + 0.2, dest.pos.z + 1.8);
      player.velocity.set(0, 0, 0);
      audio.playDoorWarp();
      spawnParticles(player.position.clone().add(new THREE.Vector3(0, 1, 0)), 0x38e8ff, 28, 7.5);
      showToast(`🚪 Warped via Anywhere Door to ${dest.name}!`);
    }
  } else if (e.code === 'KeyT') {
    world.advanceTimeOfDay(0.24);
    showToast(`🕒 Sky shifted to ${world.getTimePhaseLabel()}`);
  } else if (e.code === 'KeyM') {
    const muted = audio.toggleMute();
    showToast(muted ? '🔇 Audio Muted' : '🔊 Forest Audio Active');
  }
});

window.addEventListener('keyup', (e) => {
  input.keys[e.code] = false;
});

window.addEventListener('contextmenu', (e) => e.preventDefault());

renderer.domElement.addEventListener('mousedown', (e) => {
  if (!gameStarted) return;
  audio.init();
  if (document.pointerLockElement !== renderer.domElement) {
    renderer.domElement.requestPointerLock?.();
  }
  if (e.button === 0) input.mouseDownLeft = true;
  if (e.button === 2) input.mouseDownRight = true;
});

window.addEventListener('mouseup', (e) => {
  if (e.button === 0) input.mouseDownLeft = false;
  if (e.button === 2) input.mouseDownRight = false;
});

window.addEventListener('mousemove', (e) => {
  if (!gameStarted) return;
  if (document.pointerLockElement === renderer.domElement || input.mouseDownLeft || input.mouseDownRight) {
    camYaw -= e.movementX * 0.0025;
    camPitch = THREE.MathUtils.clamp(camPitch - e.movementY * 0.0022, -0.58, 0.68);
  }
});

window.addEventListener('wheel', (e) => {
  camDistance = THREE.MathUtils.clamp(camDistance + e.deltaY * 0.004, 4.6, 13.0);
});

// Clickable HUD Hotbar Slots
document.getElementById('slot-1').addEventListener('click', () => { player.selectSlot(1); syncHotbarUI(); });
document.getElementById('slot-2').addEventListener('click', () => { player.selectSlot(2); syncHotbarUI(); });
document.getElementById('slot-3').addEventListener('click', () => { player.activateBarrier(enemyMgr.enemies, spawnParticles, spawnFloatingText); });
document.getElementById('slot-copter').addEventListener('click', () => { player.toggleTakeCopter(); syncHotbarUI(); });

// ---------------------------------------------------------------------------
// UI Synchronization & Radar Minimap
// ---------------------------------------------------------------------------
const hpFill = document.getElementById('hp-fill');
const hpText = document.getElementById('hp-text');
const enFill = document.getElementById('en-fill');
const enText = document.getElementById('en-text');
const dorayakiCountEl = document.getElementById('dorayaki-count');
const crystalCountEl = document.getElementById('crystal-count');
const biomeEl = document.getElementById('biome-name');
const timeLabelEl = document.getElementById('time-label');
const flightPillEl = document.getElementById('flight-status-pill');
const interactPromptEl = document.getElementById('interact-prompt');
const reticleEl = document.getElementById('reticle');
const bossBarWrap = document.getElementById('boss-bar-wrap');
const bossHpFill = document.getElementById('boss-hp-fill');
const minimapCanvas = document.getElementById('minimap');
const mctx = minimapCanvas.getContext('2d');

function syncHotbarUI() {
  document.getElementById('slot-1').classList.toggle('active', player.selectedSlot === 1);
  document.getElementById('slot-2').classList.toggle('active', player.selectedSlot === 2);
  document.getElementById('slot-copter').classList.toggle('copter-on', player.isFlying);
  reticleEl.classList.toggle('shrink-mode', player.selectedSlot === 2 || player.isShrinkFiring);

  if (player.isFlying) {
    flightPillEl.innerHTML = '🚁 Take-Copter ON <kbd>F</kbd>';
    flightPillEl.classList.add('active');
  } else {
    flightPillEl.innerHTML = '👟 Walk Mode <kbd>F</kbd>';
    flightPillEl.classList.remove('active');
  }
}

function updateHUD() {
  hpFill.style.width = `${(player.hp / player.maxHp) * 100}%`;
  hpText.textContent = `${Math.round(player.hp)}/${player.maxHp}`;
  enFill.style.width = `${(player.energy / player.maxEnergy) * 100}%`;
  enText.textContent = `${Math.round(player.energy)}/${player.maxEnergy}`;
  dorayakiCountEl.textContent = String(player.dorayaki);
  crystalCountEl.textContent = `${player.crystals} / 6`;
  biomeEl.textContent = world.getBiomeAt(player.position.x, player.position.z);
  timeLabelEl.textContent = world.getTimePhaseLabel();

  if (enemyMgr.activeBoss && !enemyMgr.activeBoss.dead) {
    bossBarWrap.classList.remove('hidden');
    bossHpFill.style.width = `${(enemyMgr.activeBoss.hp / enemyMgr.activeBoss.maxHp) * 100}%`;
  } else {
    bossBarWrap.classList.add('hidden');
  }

  syncHotbarUI();
  drawMinimap();
}

function drawMinimap() {
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const scale = 0.52; // meters -> pixels

  mctx.clearRect(0, 0, w, h);

  // Subtle radar rings
  mctx.strokeStyle = 'rgba(120, 215, 255, 0.18)';
  mctx.lineWidth = 1;
  [26, 52].forEach((r) => {
    mctx.beginPath();
    mctx.arc(cx, cy, r, 0, Math.PI * 2);
    mctx.stroke();
  });

  const toMap = (wx, wz) => ({
    x: cx + (wx - player.position.x) * scale,
    y: cy + (wz - player.position.z) * scale,
  });

  // Crystal Lake indicator
  const lakeP = toMap(72, 68);
  mctx.fillStyle = 'rgba(28, 200, 232, 0.28)';
  mctx.beginPath();
  mctx.arc(lakeP.x, lakeP.y, 44 * scale, 0, Math.PI * 2);
  mctx.fill();

  // Anywhere Doors (Pink Squares)
  mctx.fillStyle = '#ff5ca8';
  for (const d of world.anywhereDoors) {
    const p = toMap(d.pos.x, d.pos.z);
    if (Math.hypot(p.x - cx, p.y - cy) < cx - 5) {
      mctx.fillRect(p.x - 3, p.y - 3, 6, 6);
    }
  }

  // Dorayaki Snacks (Warm Gold Dots)
  mctx.fillStyle = '#ffd426';
  for (const dy of world.dorayakis) {
    if (!dy.active) continue;
    const p = toMap(dy.pos.x, dy.pos.z);
    if (Math.hypot(p.x - cx, p.y - cy) < cx - 5) {
      mctx.beginPath();
      mctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
      mctx.fill();
    }
  }

  // Time Crystals (Bright Cyan Diamonds — clamped to radar edge so player can always navigate to them!)
  mctx.fillStyle = '#38e8ff';
  for (const cr of world.crystals) {
    if (cr.collected) continue;
    let p = toMap(cr.pos.x, cr.pos.z);
    const dx = p.x - cx;
    const dy = p.y - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > cx - 7) {
      p = { x: cx + (dx / dist) * (cx - 7), y: cy + (dy / dist) * (cx - 7) };
    }
    mctx.save();
    mctx.translate(p.x, p.y);
    mctx.rotate(Math.PI / 4);
    mctx.fillRect(-3.5, -3.5, 7, 7);
    mctx.restore();
  }

  // Hostile Forest Monsters (Crimson Dots)
  for (const e of enemyMgr.enemies) {
    if (e.dead) continue;
    const p = toMap(e.position.x, e.position.z);
    if (Math.hypot(p.x - cx, p.y - cy) < cx - 5) {
      mctx.fillStyle = e.isBoss ? '#ffb703' : e.isShrunk ? '#a855f7' : '#ff3b5c';
      mctx.beginPath();
      mctx.arc(p.x, p.y, e.isBoss ? 5.5 : 3.0, 0, Math.PI * 2);
      mctx.fill();
    }
  }

  // Camera Aim Cone + Doraemon Center Blip
  const mapAngle = Math.atan2(Math.sin(camYaw), Math.cos(camYaw)); // angle from +Z
  // On canvas +X is right, +Y is down (+Z), so canvas angle = pi/2 - ... wait: (dx, dy) = (sin(yaw), cos(yaw)) -> atan2(dy, dx) = atan2(cos(yaw), sin(yaw))
  const canvasAng = Math.atan2(Math.cos(camYaw), Math.sin(camYaw));
  mctx.fillStyle = 'rgba(56, 232, 255, 0.22)';
  mctx.beginPath();
  mctx.moveTo(cx, cy);
  mctx.arc(cx, cy, 24, canvasAng - 0.42, canvasAng + 0.42);
  mctx.closePath();
  mctx.fill();

  mctx.fillStyle = '#0099f2';
  mctx.strokeStyle = '#ffffff';
  mctx.lineWidth = 2;
  mctx.beginPath();
  mctx.arc(cx, cy, 4.8, 0, Math.PI * 2);
  mctx.fill();
  mctx.stroke();
}

// ---------------------------------------------------------------------------
// Asset Loading & Startup Sequence
// ---------------------------------------------------------------------------
const startBtn = document.getElementById('start-btn');
const loadingFill = document.getElementById('loading-fill');
const loadingStatus = document.getElementById('loading-status');
const overlayScreen = document.getElementById('overlay-screen');

async function bootGameAssets() {
  try {
    loadingStatus.textContent = 'Importing 3D Forest Scene (forest_scene.glb)...';
    loadingFill.style.width = '35%';
    await world.loadForestGLB();

    loadingStatus.textContent = 'Importing Articulated Explorer Doraemon (doraemon.glb)...';
    loadingFill.style.width = '72%';
    await player.loadDoraemonGLB();

    loadingStatus.textContent = 'Spawning 3D Forest Creatures & Guardians (enemies.glb)...';
    loadingFill.style.width = '95%';
    await enemyMgr.loadEnemiesGLB();

    loadingFill.style.width = '100%';
    loadingStatus.textContent = '✅ All 3D glTF 2.0 Assets Imported & Ready!';
    startBtn.disabled = false;
    startBtn.textContent = '🚀 Start 3D Forest Expedition';
  } catch (err) {
    console.error('Asset load error:', err);
    loadingStatus.textContent = `Asset Load Error: ${err.message}`;
  }
}

startBtn.addEventListener('click', () => {
  audio.init();
  gameStarted = true;
  overlayScreen.classList.add('hidden');
  document.getElementById('hud-top').classList.remove('hidden');
  document.getElementById('hud-bottom').classList.remove('hidden');
  reticleEl.classList.remove('hidden');
  renderer.domElement.requestPointerLock?.();
  showToast('🌲 Welcome to the Forest Sanctuary! Press [F] to fly with Take-Copter or [1]/[2] for 4D Gadgets!');
});

// ---------------------------------------------------------------------------
// Main 60FPS Real-Time 3D Game Loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  const elapsed = clock.elapsedTime;

  if (!gameStarted) {
    // Scenic Live 3D Orbit Preview on Title Screen
    world.update(dt, elapsed, player.position);
    player._animateRig(dt, elapsed, 0);
    const orbitAngle = elapsed * 0.28;
    camera.position.set(
      player.position.x + Math.sin(orbitAngle) * 9.5,
      player.position.y + 3.8,
      player.position.z + Math.cos(orbitAngle) * 9.5
    );
    camera.lookAt(player.position.x, player.position.y + 1.4, player.position.z - 2.0);
    renderer.render(scene, camera);
    return;
  }

  // 1. Handle Gadget Firing (Air Cannon & Small Light Shrink Beam)
  const wantShrink =
    (input.mouseDownRight || (player.selectedSlot === 2 && input.mouseDownLeft)) &&
    player.energy > 1.0;

  player.isShrinkFiring = wantShrink;
  player._syncEquippedGadgetMeshes();

  if (wantShrink) {
    player.energy = Math.max(0, player.energy - 9.5 * dt);
    const origin = player.getMuzzleWorldPos(false);
    const aimDir = getCameraAimRay();
    player.shrinkBeamMesh.visible = true;
    player.shrinkBeamMesh.position.copy(origin);
    player.shrinkBeamMesh.lookAt(origin.clone().add(aimDir));
    player.shrinkBeamMesh.rotateZ(elapsed * 8.0);
    audio.setShrinkBeamActive(true);
    enemyMgr.applyShrinkBeam(origin, aimDir, dt, spawnParticles, spawnFloatingText);
  } else {
    player.shrinkBeamMesh.visible = false;
    audio.setShrinkBeamActive(false);
  }

  if (input.mouseDownLeft && player.selectedSlot === 1 && !input.mouseDownRight) {
    fireAirCannon();
  }

  // 2. Update Doraemon, World, and Enemy AI
  player.update(dt, elapsed, input, camYaw, camPitch);
  world.update(dt, elapsed, player.position);
  enemyMgr.update(dt, elapsed, player, camera, spawnParticles, spawnFloatingText);

  // 3. Update Air Cannon Shockwave Projectiles
  for (let i = airRings.length - 1; i >= 0; i--) {
    const r = airRings[i];
    r.life -= dt;
    r.age += dt;
    r.mesh.position.addScaledVector(r.vel, dt);
    r.mesh.scale.setScalar(1.0 + r.age * 2.2);

    let hitSomething = false;
    for (const enemy of enemyMgr.enemies) {
      if (enemy.dead) continue;
      const eCenter = enemy.position.clone().add(new THREE.Vector3(0, 1.05 * (enemy.currentScale / enemy.baseScale), 0));
      if (r.mesh.position.distanceTo(eCenter) < enemy.radius * (enemy.currentScale / enemy.baseScale) + 0.95) {
        const push = r.vel.clone().normalize().setY(0.28).multiplyScalar(13.5);
        enemy.applyHit(34, push, spawnParticles, spawnFloatingText);

        // Secondary AoE Shockwave Splash
        for (const other of enemyMgr.enemies) {
          if (other !== enemy && !other.dead && other.position.distanceTo(enemy.position) < 3.8) {
            other.applyHit(16, push.clone().multiplyScalar(0.5), null, spawnFloatingText);
          }
        }
        hitSomething = true;
        break;
      }
    }

    const groundH = world.getTerrainHeight(r.mesh.position.x, r.mesh.position.z);
    if (hitSomething || r.life <= 0 || r.mesh.position.y <= groundH) {
      if (r.mesh.position.y <= groundH && !hitSomething) {
        spawnParticles(r.mesh.position, 0x66f2ff, 8, 4.0);
      }
      scene.remove(r.mesh);
      airRings.splice(i, 1);
    }
  }

  // 4. Update 3D Particle Bursts
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    p.vel.y -= 14.0 * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.scale.setScalar(Math.max(0.01, p.life / p.maxLife));
    if (p.life <= 0) {
      scene.remove(p.mesh);
      particles.splice(i, 1);
    }
  }

  // 5. Check Collectible Pickups (Dorayaki & Time Crystals) & Anywhere Door Proximity
  for (const dy of world.dorayakis) {
    if (!dy.active) continue;
    if (player.position.distanceTo(dy.pos) < 2.2) {
      dy.active = false;
      dy.mesh.visible = false;
      player.dorayaki += 1;
      player.energy = Math.min(player.maxEnergy, player.energy + 18);
      audio.playPickup('dorayaki');
      spawnParticles(dy.pos, 0xffd426, 14, 4.8);
      spawnFloatingText(dy.pos, '+1 Dorayaki 🥞', '#ffd426');
    }
  }

  for (const cr of world.crystals) {
    if (cr.collected) continue;
    if (player.position.distanceTo(cr.pos) < 2.8) {
      cr.collected = true;
      cr.mesh.visible = false;
      cr.beam.visible = false;
      player.crystals += 1;
      player.hp = Math.min(player.maxHp, player.hp + 30);
      player.energy = player.maxEnergy;
      audio.playPickup('crystal');
      spawnParticles(cr.pos, 0x38e8ff, 32, 8.5);
      spawnFloatingText(cr.pos, `💎 Time Crystal (${player.crystals}/6)!`, '#38e8ff');

      if (player.crystals >= 6 && !enemyMgr.bossSpawned) {
        enemyMgr.spawnTitanBoss(player.position, showToast);
      } else {
        showToast(`💎 Recovered Time Crystal from ${cr.biome} (${player.crystals}/6)!`);
      }
    }
  }

  nearestDoor = null;
  for (const door of world.anywhereDoors) {
    if (player.position.distanceTo(door.pos) < 3.6) {
      nearestDoor = door;
      break;
    }
  }
  if (nearestDoor) {
    const dest = world.anywhereDoors[nearestDoor.targetIdx];
    interactPromptEl.innerHTML = `Press <kbd>E</kbd> to Warp to <strong>${dest.name}</strong> via Anywhere Door`;
    interactPromptEl.classList.remove('hidden');
  } else {
    interactPromptEl.classList.add('hidden');
  }

  // 6. Smooth 3rd-Person Over-Shoulder Camera with Terrain Anti-Clip
  const aimDir = getCameraAimRay();
  const pivot = new THREE.Vector3(player.position.x, player.position.y + 1.55, player.position.z);
  const rightOffset = new THREE.Vector3(Math.sin(camYaw), 0, Math.cos(camYaw))
    .cross(new THREE.Vector3(0, 1, 0))
    .multiplyScalar(0.45);
  const desiredCamPos = pivot
    .clone()
    .add(rightOffset)
    .addScaledVector(aimDir, -camDistance);

  const camGround = world.getTerrainHeight(desiredCamPos.x, desiredCamPos.z) + 0.95;
  if (desiredCamPos.y < camGround) desiredCamPos.y = camGround;

  camera.position.lerp(desiredCamPos, Math.min(1, dt * 16.0));
  const lookTarget = pivot.clone().add(rightOffset).addScaledVector(aimDir, 14.0);
  camera.lookAt(lookTarget);

  // 7. Refresh HUD & Render
  updateHUD();
  renderer.render(scene, camera);
}

bootGameAssets();
animate();
