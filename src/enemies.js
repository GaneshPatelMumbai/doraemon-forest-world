import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export class EnemyManager {
  constructor(scene, world, audio) {
    this.scene = scene;
    this.world = world;
    this.audio = audio;
    this.templates = {};
    this.enemies = [];
    this.enemyProjectiles = [];
    this.bossSpawned = false;
    this.bossDefeated = false;
    this.activeBoss = null;

    this.stingerGeo = new THREE.SphereGeometry(0.24, 10, 10);
    this.stingerMat = new THREE.MeshBasicMaterial({ color: 0xff3b5c });
  }

  async loadEnemiesGLB() {
    const loader = new GLTFLoader();
    const gltf = await new Promise((resolve, reject) => {
      loader.load('./models/enemies.glb', resolve, undefined, reject);
    });

    gltf.scene.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      }
    });

    this.templates = {
      boar: gltf.scene.getObjectByName('Enemy_ShadowBoar'),
      golem: gltf.scene.getObjectByName('Enemy_ForestGolem'),
      wasp: gltf.scene.getObjectByName('Enemy_MechaWasp'),
    };

    this._spawnInitialPopulation();
  }

  _spawnInitialPopulation() {
    // 10 Shadow Boars patrolling forest trails
    const boarCoords = [
      [-28, -24], [32, -28], [-48, 22], [44, -56], [-62, -55],
      [25, 42], [-22, 68], [92, -45], [-98, -32], [58, 92],
    ];
    for (const [x, z] of boarCoords) {
      this.spawnEnemy('boar', x, z);
    }

    // 6 Forest Golems guarding ruins & crystal groves
    const golemCoords = [
      [82, -88], [-86, -74], [96, 48], [-76, 78], [-22, 104], [62, -18],
    ];
    for (const [x, z] of golemCoords) {
      this.spawnEnemy('golem', x, z);
    }

    // 7 Hovering Mecha-Wasps scouting the canopy
    const waspCoords = [
      [0, -34], [52, -42], [-44, -46], [76, 36], [-64, 58], [18, 82], [-90, 20],
    ];
    for (const [x, z] of waspCoords) {
      this.spawnEnemy('wasp', x, z);
    }
  }

  spawnEnemy(type, x, z, isBoss = false) {
    const tpl = this.templates[type];
    if (!tpl) return null;

    const mesh = tpl.clone(true);
    const groundY = Math.max(this.world.waterLevel, this.world.getTerrainHeight(x, z));
    const baseScale = isBoss ? 2.35 : 1.0;
    mesh.scale.setScalar(baseScale);

    const y = type === 'wasp' ? groundY + 2.2 : groundY;
    mesh.position.set(x, y, z);
    this.scene.add(mesh);

    // Floating Overhead HP Bar
    const hpBg = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 0.16),
      new THREE.MeshBasicMaterial({ color: 0x111827, side: THREE.DoubleSide })
    );
    const hpFg = new THREE.Mesh(
      new THREE.PlaneGeometry(1.44, 0.11),
      new THREE.MeshBasicMaterial({ color: isBoss ? 0xffb703 : 0xff3b5c, side: THREE.DoubleSide })
    );
    hpFg.position.z = 0.01;
    const hpGroup = new THREE.Group();
    hpGroup.add(hpBg, hpFg);
    const barHeight = isBoss ? 8.2 : type === 'golem' ? 3.6 : 2.25;
    hpGroup.position.set(x, y + barHeight, z);
    hpGroup.visible = isBoss;
    this.scene.add(hpGroup);

    const stats = {
      boar: { hp: 75, speed: 7.8, dmg: 14, radius: 1.05, aggro: 26 },
      golem: { hp: 150, speed: 4.5, dmg: 22, radius: 1.45, aggro: 28 },
      wasp: { hp: 60, speed: 8.5, dmg: 12, radius: 0.95, aggro: 32 },
    }[type];

    const maxHp = isBoss ? 520 : stats.hp;

    const enemy = {
      type,
      isBoss,
      mesh,
      hpGroup,
      hpFg,
      barHeight,
      homePos: new THREE.Vector3(x, y, z),
      position: new THREE.Vector3(x, y, z),
      velocity: new THREE.Vector3(),
      heading: Math.random() * Math.PI * 2,
      maxHp,
      hp: maxHp,
      baseSpeed: isBoss ? 5.6 : stats.speed,
      baseDmg: isBoss ? 28 : stats.dmg,
      baseScale,
      currentScale: baseScale,
      radius: stats.radius * baseScale,
      aggroRange: isBoss ? 55 : stats.aggro,
      shrinkMeter: 0,
      isShrunk: false,
      shrunkTimer: 0,
      attackCooldown: 1.0 + Math.random(),
      patrolAngle: Math.random() * Math.PI * 2,
      animPhase: Math.random() * 10,
      hitFlash: 0,
      dead: false,
      respawnTimer: 0,

      // Cached limb nodes for animation
      limbs: {
        boarFL: mesh.getObjectByName('Boar_Leg_FL'),
        boarFR: mesh.getObjectByName('Boar_Leg_FR'),
        boarBL: mesh.getObjectByName('Boar_Leg_BL'),
        boarBR: mesh.getObjectByName('Boar_Leg_BR'),
        golemArmL: mesh.getObjectByName('Golem_Arm_L'),
        golemArmR: mesh.getObjectByName('Golem_Arm_R'),
        golemLegL: mesh.getObjectByName('Golem_Leg_L'),
        golemLegR: mesh.getObjectByName('Golem_Leg_R'),
        waspWingL: mesh.getObjectByName('Wasp_Wing_L'),
        waspWingR: mesh.getObjectByName('Wasp_Wing_R'),
      },

      applyHit: (dmg, impulse, spawnParticles, spawnFloatingText) => {
        if (enemy.dead) return;
        const mult = enemy.isShrunk ? 2.2 : 1.0;
        const finalDmg = Math.round(dmg * mult);
        enemy.hp = Math.max(0, enemy.hp - finalDmg);
        enemy.hpGroup.visible = true;
        enemy.hitFlash = 0.18;
        if (impulse) {
          enemy.velocity.add(impulse.clone().multiplyScalar(enemy.isBoss ? 0.35 : 1.0));
        }
        this.audio.playHit(enemy.isShrunk);

        if (spawnFloatingText) {
          const label = enemy.isShrunk ? `${finalDmg} MINI-CRIT! ✨` : `-${finalDmg}`;
          const col = enemy.isShrunk ? '#ffd426' : '#38e8ff';
          spawnFloatingText(enemy.position.clone().add(new THREE.Vector3(0, enemy.barHeight * 0.8, 0)), label, col);
        }
        if (spawnParticles) {
          spawnParticles(enemy.position.clone().add(new THREE.Vector3(0, 1.0, 0)), 0x38e8ff, 12, 5.5);
        }

        if (enemy.hp <= 0) {
          this._defeatEnemy(enemy, spawnParticles, spawnFloatingText);
        }
      },
    };

    this.enemies.push(enemy);
    if (isBoss) {
      this.activeBoss = enemy;
      this.bossSpawned = true;
    }
    return enemy;
  }

  spawnTitanBoss(playerPos, onToast) {
    if (this.bossSpawned) return;
    // Spawn near player or Ancient Ruin Sanctuary Clearing
    const angle = Math.random() * Math.PI * 2;
    const bx = THREE.MathUtils.clamp(playerPos.x + Math.cos(angle) * 24, -120, 120);
    const bz = THREE.MathUtils.clamp(playerPos.z + Math.sin(angle) * 24, -120, 120);
    this.spawnEnemy('golem', bx, bz, true);
    if (onToast) {
      onToast('⚠️ All 6 Time Crystals Resonating! The ANCIENT TITAN GOLEM has awakened nearby!');
    }
  }

  _defeatEnemy(enemy, spawnParticles, spawnFloatingText) {
    enemy.dead = true;
    enemy.mesh.visible = false;
    enemy.hpGroup.visible = false;
    enemy.respawnTimer = enemy.isBoss ? 999999 : 28.0;

    if (spawnParticles) {
      spawnParticles(enemy.position.clone().add(new THREE.Vector3(0, 1.2, 0)), 0xffd426, enemy.isBoss ? 55 : 22, 9.0);
    }

    // Drop delicious Dorayaki reward!
    if (enemy.isBoss) {
      this.bossDefeated = true;
      for (let i = 0; i < 5; i++) {
        this.world.spawnDorayakiAt(
          enemy.position.x + (Math.random() - 0.5) * 4,
          this.world.getTerrainHeight(enemy.position.x, enemy.position.z),
          enemy.position.z + (Math.random() - 0.5) * 4
        );
      }
      if (spawnFloatingText) {
        spawnFloatingText(enemy.position.clone().add(new THREE.Vector3(0, 3.2, 0)), '🏆 TITAN GOLEM DEFEATED! FOREST SAVED!', '#ffd426');
      }
    } else if (Math.random() < 0.65) {
      const gy = Math.max(this.world.waterLevel + 0.5, this.world.getTerrainHeight(enemy.position.x, enemy.position.z));
      this.world.spawnDorayakiAt(enemy.position.x, gy, enemy.position.z);
      if (spawnFloatingText) {
        spawnFloatingText(enemy.position.clone().add(new THREE.Vector3(0, 1.8, 0)), '🥞 Dorayaki Dropped!', '#ffd426');
      }
    }
  }

  applyShrinkBeam(origin, aimDir, dt, spawnParticles, spawnFloatingText) {
    const maxRange = 18.5;
    const cosCone = Math.cos(THREE.MathUtils.degToRad(22));

    // 1. Shrink Enemies in Small Light Cone
    for (const enemy of this.enemies) {
      if (enemy.dead) continue;
      const center = enemy.position.clone().add(new THREE.Vector3(0, 1.0, 0));
      const toTarget = center.sub(origin);
      const dist = toTarget.length();
      if (dist > maxRange || dist < 0.2) continue;
      if (toTarget.normalize().dot(aimDir) < cosCone) continue;

      const rate = enemy.isBoss ? 0.65 : 1.55;
      enemy.shrinkMeter = Math.min(1.0, enemy.shrinkMeter + dt * rate);
      if (Math.random() < 0.35 && spawnParticles) {
        spawnParticles(enemy.position.clone().add(new THREE.Vector3(0, 1.0, 0)), 0xffdf4d, 2, 2.5);
      }

      if (enemy.shrinkMeter >= 1.0 && !enemy.isShrunk) {
        enemy.isShrunk = true;
        enemy.shrunkTimer = 14.0;
        this.audio.playPickup('dorayaki');
        if (spawnFloatingText) {
          spawnFloatingText(enemy.position.clone().add(new THREE.Vector3(0, 2.2, 0)), 'SHRUNK! (2.2x DMG!) 🔦', '#ffd426');
        }
      } else if (enemy.isShrunk) {
        enemy.shrunkTimer = 14.0;
      }
    }

    // 2. Shrink Giant Forest Boulders out of Doraemon's path!
    for (const col of this.world.colliders) {
      if (!col.shrinkable || col.shrunk || !col.mesh) continue;
      const rockPos = new THREE.Vector3(col.x, this.world.getTerrainHeight(col.x, col.z) + 0.8, col.z);
      const toRock = rockPos.clone().sub(origin);
      const dist = toRock.length();
      if (dist > maxRange) continue;
      if (toRock.normalize().dot(aimDir) < cosCone) continue;

      col.shrinkAmount = (col.shrinkAmount || 0) + dt * 1.6;
      const targetScale = col.baseScale * Math.max(0.24, 1.0 - col.shrinkAmount * 0.76);
      col.mesh.scale.setScalar(targetScale);
      if (Math.random() < 0.3 && spawnParticles) {
        spawnParticles(rockPos, 0xffdf4d, 2, 2.2);
      }
      if (col.shrinkAmount >= 1.0) {
        col.shrunk = true;
        col.r = col.baseR * 0.24;
        if (spawnFloatingText) {
          spawnFloatingText(rockPos.add(new THREE.Vector3(0, 1.2, 0)), 'Mini Boulder! 🔦', '#ffd426');
        }
      }
    }
  }

  update(dt, elapsed, player, camera, spawnParticles, spawnFloatingText) {
    for (const enemy of this.enemies) {
      if (enemy.dead) {
        enemy.respawnTimer -= dt;
        if (enemy.respawnTimer <= 0 && !enemy.isBoss) {
          enemy.dead = false;
          enemy.hp = enemy.maxHp;
          enemy.isShrunk = false;
          enemy.shrinkMeter = 0;
          enemy.position.copy(enemy.homePos);
          enemy.mesh.visible = true;
          enemy.hpGroup.visible = false;
        }
        continue;
      }

      // Shrink scale lerp & duration
      if (enemy.isShrunk) {
        enemy.shrunkTimer -= dt;
        if (enemy.shrunkTimer <= 0) {
          enemy.isShrunk = false;
          enemy.shrinkMeter = 0;
        }
      } else {
        enemy.shrinkMeter = Math.max(0, enemy.shrinkMeter - dt * 0.25);
      }

      const desiredScale = enemy.isShrunk ? enemy.baseScale * 0.40 : enemy.baseScale * (1.0 - enemy.shrinkMeter * 0.28);
      enemy.currentScale = THREE.MathUtils.lerp(enemy.currentScale, desiredScale, Math.min(1, dt * 8.0));
      enemy.mesh.scale.setScalar(enemy.currentScale);

      // AI Movement & Attack
      const toPlayer = player.position.clone().sub(enemy.position);
      const horizDist = Math.hypot(toPlayer.x, toPlayer.z);
      const fullDist = toPlayer.length();
      const speedMult = enemy.isShrunk ? 0.55 : 1.0;

      enemy.attackCooldown = Math.max(0, enemy.attackCooldown - dt);

      if (fullDist < enemy.aggroRange && Math.hypot(player.position.x, player.position.z) > 13.5) {
        // Chase / Engage Player (Sanctuary inner circle radius 13.5m is a peaceful safe zone!)
        const targetHeading = Math.atan2(toPlayer.x, toPlayer.z);
        let dAng = targetHeading - enemy.heading;
        while (dAng > Math.PI) dAng -= Math.PI * 2;
        while (dAng < -Math.PI) dAng += Math.PI * 2;
        enemy.heading += dAng * Math.min(1, dt * 6.5);

        if (enemy.type === 'wasp') {
          // Hover & strafe at medium range, firing plasma stingers
          const desiredDist = 11.0;
          const moveFactor = horizDist > desiredDist ? 1.0 : horizDist < 6.5 ? -0.6 : 0.0;
          const dirX = Math.sin(enemy.heading) * moveFactor + Math.cos(enemy.heading) * 0.45;
          const dirZ = Math.cos(enemy.heading) * moveFactor - Math.sin(enemy.heading) * 0.45;
          enemy.velocity.x = THREE.MathUtils.lerp(enemy.velocity.x, dirX * enemy.baseSpeed * speedMult, dt * 4);
          enemy.velocity.z = THREE.MathUtils.lerp(enemy.velocity.z, dirZ * enemy.baseSpeed * speedMult, dt * 4);

          if (enemy.attackCooldown <= 0 && fullDist < 24) {
            enemy.attackCooldown = 2.3;
            this._fireEnemyStinger(enemy, player.position);
          }
        } else {
          // Ground pursuit (Shadow Boar & Forest Golem)
          const spd = enemy.baseSpeed * speedMult;
          enemy.velocity.x = THREE.MathUtils.lerp(enemy.velocity.x, Math.sin(enemy.heading) * spd, dt * 5.5);
          enemy.velocity.z = THREE.MathUtils.lerp(enemy.velocity.z, Math.cos(enemy.heading) * spd, dt * 5.5);

          const reach = enemy.radius + 1.05;
          if (horizDist < reach && Math.abs(player.position.y - enemy.position.y) < (enemy.isBoss ? 4.5 : 2.2)) {
            if (enemy.attackCooldown <= 0) {
              enemy.attackCooldown = enemy.isBoss ? 1.5 : 1.25;
              const dmg = enemy.baseDmg * (enemy.isShrunk ? 0.30 : 1.0);
              const kb = toPlayer.setY(0.45).normalize().multiplyScalar(enemy.isBoss ? 15 : 9.5);
              player.takeDamage(dmg, kb, spawnFloatingText);
            }
          }
        }
      } else {
        // Peaceful Woodland Patrol around home territory
        enemy.patrolAngle += dt * 0.55;
        const targetX = enemy.homePos.x + Math.cos(enemy.patrolAngle) * 6.5;
        const targetZ = enemy.homePos.z + Math.sin(enemy.patrolAngle) * 6.5;
        const dx = targetX - enemy.position.x;
        const dz = targetZ - enemy.position.z;
        enemy.heading = Math.atan2(dx, dz);
        enemy.velocity.x = THREE.MathUtils.lerp(enemy.velocity.x, Math.sin(enemy.heading) * enemy.baseSpeed * 0.42, dt * 4);
        enemy.velocity.z = THREE.MathUtils.lerp(enemy.velocity.z, Math.cos(enemy.heading) * enemy.baseSpeed * 0.42, dt * 4);
      }

      // Integrate enemy position & terrain height
      enemy.position.addScaledVector(enemy.velocity, dt);
      const groundY = Math.max(this.world.waterLevel, this.world.getTerrainHeight(enemy.position.x, enemy.position.z));
      if (enemy.type === 'wasp') {
        const targetHover = Math.max(groundY + 2.4, player.position.y + 1.2) + Math.sin(elapsed * 3.8 + enemy.animPhase) * 0.35;
        enemy.position.y = THREE.MathUtils.lerp(enemy.position.y, targetHover, dt * 3.5);
      } else {
        enemy.position.y = groundY;
        enemy.velocity.y = 0;
      }

      enemy.mesh.position.copy(enemy.position);
      enemy.mesh.rotation.y = enemy.heading;

      // Update Overhead Health Bar billboard
      const barY = enemy.position.y + enemy.barHeight * (enemy.currentScale / enemy.baseScale);
      enemy.hpGroup.position.set(enemy.position.x, barY, enemy.position.z);
      enemy.hpGroup.quaternion.copy(camera.quaternion);
      const hpRatio = Math.max(0.001, enemy.hp / enemy.maxHp);
      enemy.hpFg.scale.x = hpRatio;
      enemy.hpFg.position.x = -(1 - hpRatio) * 0.72;

      // Procedural Creature Limb Animations
      this._animateEnemyLimbs(enemy, dt, elapsed);
    }

    // Update Enemy Stinger Projectiles
    for (let i = this.enemyProjectiles.length - 1; i >= 0; i--) {
      const p = this.enemyProjectiles[i];
      p.life -= dt;
      p.mesh.position.addScaledVector(p.vel, dt);

      const pCenter = player.position.clone().add(new THREE.Vector3(0, 1.0, 0));
      if (p.mesh.position.distanceTo(pCenter) < 1.15) {
        player.takeDamage(p.dmg, p.vel.clone().normalize().multiplyScalar(6), spawnFloatingText);
        this.scene.remove(p.mesh);
        this.enemyProjectiles.splice(i, 1);
        continue;
      }

      if (p.life <= 0 || p.mesh.position.y < this.world.getTerrainHeight(p.mesh.position.x, p.mesh.position.z)) {
        this.scene.remove(p.mesh);
        this.enemyProjectiles.splice(i, 1);
      }
    }
  }

  _fireEnemyStinger(enemy, targetPos) {
    const start = enemy.position.clone().add(new THREE.Vector3(0, 1.35 * (enemy.currentScale / enemy.baseScale), 0));
    const aim = targetPos.clone().add(new THREE.Vector3(0, 1.0, 0)).sub(start).normalize();
    const mesh = new THREE.Mesh(this.stingerGeo, this.stingerMat);
    mesh.position.copy(start);
    this.scene.add(mesh);
    this.enemyProjectiles.push({
      mesh,
      vel: aim.multiplyScalar(17.5),
      dmg: enemy.isShrunk ? 4 : 11,
      life: 2.6,
    });
  }

  _animateEnemyLimbs(enemy, dt, elapsed) {
    const spd = Math.hypot(enemy.velocity.x, enemy.velocity.z);
    enemy.animPhase += dt * (4.0 + spd * 1.4);
    const L = enemy.limbs;

    if (enemy.type === 'boar') {
      const gallop = Math.sin(enemy.animPhase) * Math.min(0.65, spd * 0.08);
      if (L.boarFL) L.boarFL.rotation.x = gallop;
      if (L.boarFR) L.boarFR.rotation.x = -gallop;
      if (L.boarBL) L.boarBL.rotation.x = -gallop;
      if (L.boarBR) L.boarBR.rotation.x = gallop;
    } else if (enemy.type === 'golem') {
      const stomp = Math.sin(enemy.animPhase * 0.65) * Math.min(0.5, spd * 0.09);
      if (L.golemLegL) L.golemLegL.rotation.x = stomp;
      if (L.golemLegR) L.golemLegR.rotation.x = -stomp;
      if (L.golemArmL) L.golemArmL.rotation.x = -stomp * 1.25 - 0.15;
      if (L.golemArmR) L.golemArmR.rotation.x = stomp * 1.25 - 0.15;
    } else if (enemy.type === 'wasp') {
      const buzz = Math.sin(elapsed * 48.0) * 0.55;
      if (L.waspWingL) L.waspWingL.rotation.z = buzz;
      if (L.waspWingR) L.waspWingR.rotation.z = -buzz;
    }
  }
}
