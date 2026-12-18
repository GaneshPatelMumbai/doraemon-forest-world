import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const UP = new THREE.Vector3(0, 1, 0);

export class DoraemonPlayer {
  constructor(scene, world, audio) {
    this.scene = scene;
    this.world = world;
    this.audio = audio;

    this.group = new THREE.Group();
    this.position = new THREE.Vector3(0, 0, 8);
    this.velocity = new THREE.Vector3();
    this.heading = Math.PI; // Face Sanctuary Torii (-Z) initially
    this.group.position.copy(this.position);
    this.scene.add(this.group);

    // Stats & Inventory
    this.maxHp = 100;
    this.hp = 100;
    this.maxEnergy = 100;
    this.energy = 100;
    this.dorayaki = 3;
    this.crystals = 0;

    // Movement & State
    this.onGround = true;
    this.isFlying = false;
    this.walkSpeed = 10.5;
    this.sprintSpeed = 16.5;
    this.flySpeed = 18.5;
    this.animTime = 0;

    // Gadget State
    this.selectedSlot = 1; // 1 = Air Cannon, 2 = Small Light
    this.fireCooldown = 0;
    this.recoilTimer = 0;
    this.isShrinkFiring = false;
    this.barrierTimer = 0;
    this.barrierCooldown = 0;
    this.invulnTimer = 0;

    // Rig node references populated on GLB load
    this.rig = {};

    this._createGadgetVFX();
  }

  _createGadgetVFX() {
    // Translucent spinning rotor blur disc for Take-Copter
    const discGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.015, 24);
    const discMat = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.rotorBlurDisc = new THREE.Mesh(discGeo, discMat);
    this.rotorBlurDisc.visible = false;

    // Volumetric Golden Cone for Small Light (Shrink Ray)
    const coneGeo = new THREE.ConeGeometry(3.2, 16.5, 24, 1, true);
    // Shift cone tip to origin and extend along +Z
    coneGeo.translate(0, -8.25, 0);
    coneGeo.rotateX(-Math.PI / 2);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xffdf4d,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.shrinkBeamMesh = new THREE.Mesh(coneGeo, coneMat);
    this.shrinkBeamMesh.visible = false;
    this.scene.add(this.shrinkBeamMesh);

    // 4D Barrier Ball Protective Forcefield Dome
    const shieldGeo = new THREE.IcosahedronGeometry(1.55, 2);
    const shieldMat = new THREE.MeshStandardMaterial({
      color: 0x38e8ff,
      emissive: 0x0088cc,
      emissiveIntensity: 0.65,
      transparent: true,
      opacity: 0.34,
      roughness: 0.1,
      metalness: 0.3,
      wireframe: false,
    });
    this.barrierMesh = new THREE.Mesh(shieldGeo, shieldMat);
    this.barrierMesh.position.set(0, 1.05, 0);
    this.barrierMesh.visible = false;
    this.group.add(this.barrierMesh);

    // Ground blob shadow ring for crisp spatial platforming feedback
    const shadowGeo = new THREE.CircleGeometry(0.68, 24);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.groundIndicator = new THREE.Mesh(shadowGeo, shadowMat);
    this.scene.add(this.groundIndicator);
  }

  async loadDoraemonGLB() {
    const loader = new GLTFLoader();
    const gltf = await new Promise((resolve, reject) => {
      loader.load('./models/doraemon.glb', resolve, undefined, reject);
    });

    this.modelRoot = gltf.scene;
    this.modelRoot.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });

    this.rig = {
      hips: this.modelRoot.getObjectByName('Doraemon_Hips'),
      head: this.modelRoot.getObjectByName('Doraemon_Head'),
      cape: this.modelRoot.getObjectByName('Explorer_Cape'),
      copterRoot: this.modelRoot.getObjectByName('TakeCopter_Root'),
      copterBlades: this.modelRoot.getObjectByName('TakeCopter_Blades'),
      armL: this.modelRoot.getObjectByName('Doraemon_Arm_L'),
      armR: this.modelRoot.getObjectByName('Doraemon_Arm_R'),
      legL: this.modelRoot.getObjectByName('Doraemon_Leg_L'),
      legR: this.modelRoot.getObjectByName('Doraemon_Leg_R'),
      airCannon: this.modelRoot.getObjectByName('Gadget_AirCannon'),
      smallLight: this.modelRoot.getObjectByName('Gadget_SmallLight'),
    };

    if (this.rig.copterBlades) {
      this.rig.copterBlades.add(this.rotorBlurDisc);
    }
    if (this.rig.copterRoot) {
      this.rig.copterRoot.scale.setScalar(0.001);
      this.rig.copterRoot.visible = false;
    }

    this.group.add(this.modelRoot);
    this.position.y = this.world.getTerrainHeight(this.position.x, this.position.z);
    this.group.position.copy(this.position);
    this._syncEquippedGadgetMeshes();
  }

  selectSlot(slot) {
    if (slot === 1 || slot === 2) {
      this.selectedSlot = slot;
      this._syncEquippedGadgetMeshes();
    }
  }

  _syncEquippedGadgetMeshes() {
    if (this.rig.airCannon) {
      this.rig.airCannon.visible = this.selectedSlot === 1;
    }
    if (this.rig.smallLight) {
      this.rig.smallLight.visible = this.selectedSlot === 2 || this.isShrinkFiring;
    }
  }

  toggleTakeCopter() {
    if (!this.isFlying && this.energy < 8) return false;
    this.isFlying = !this.isFlying;
    if (this.isFlying) {
      this.onGround = false;
      this.velocity.y = Math.max(this.velocity.y, 5.5);
      this.audio.playJump();
    } else {
      this.audio.setCopterActive(false);
    }
    return this.isFlying;
  }

  jumpOrAscend() {
    if (this.isFlying) return;
    if (this.onGround) {
      this.velocity.y = 10.8;
      this.onGround = false;
      this.audio.playJump();
    } else if (this.energy >= 10) {
      // Midair Spacebar activates Take-Copter automatically!
      this.toggleTakeCopter();
    }
  }

  activateBarrier(enemies, spawnParticles, spawnFloatingText) {
    if (this.barrierCooldown > 0 || this.energy < 22) return false;
    this.energy -= 22;
    this.barrierTimer = 4.5;
    this.barrierCooldown = 6.0;
    this.audio.playBarrierPulse();

    // Radial knockback & shockwave damage to surrounding monsters
    for (const enemy of enemies) {
      if (enemy.dead) continue;
      const delta = enemy.position.clone().sub(this.position);
      const dist = delta.length();
      if (dist < 10.5) {
        const pushDir = delta.setY(0.35).normalize();
        enemy.applyHit(26, pushDir.multiplyScalar(16), spawnParticles, spawnFloatingText);
      }
    }
    spawnParticles(this.position.clone().add(new THREE.Vector3(0, 1.1, 0)), 0x38e8ff, 26, 9.0);
    return true;
  }

  eatDorayaki(spawnParticles, spawnFloatingText) {
    if (this.dorayaki <= 0) return false;
    if (this.hp >= this.maxHp && this.energy >= this.maxEnergy - 2) return false;
    this.dorayaki -= 1;
    this.hp = Math.min(this.maxHp, this.hp + 45);
    this.energy = Math.min(this.maxEnergy, this.energy + 55);
    this.audio.playPickup('dorayaki');
    spawnParticles(this.position.clone().add(new THREE.Vector3(0, 1.2, 0)), 0xffd426, 20, 5.5);
    spawnFloatingText(this.position.clone().add(new THREE.Vector3(0, 2.2, 0)), '+45 HP  +55 EN 🥞', '#ffd426');
    return true;
  }

  takeDamage(amount, knockbackVec, spawnFloatingText) {
    if (this.invulnTimer > 0 || this.barrierTimer > 0) {
      if (this.barrierTimer > 0 && spawnFloatingText) {
        spawnFloatingText(this.position.clone().add(new THREE.Vector3(0, 2.1, 0)), 'BLOCKED 🛡️', '#38e8ff');
      }
      return;
    }
    this.hp = Math.max(0, this.hp - amount);
    this.invulnTimer = 0.75;
    if (knockbackVec) {
      this.velocity.add(knockbackVec);
    }
    this.audio.playHit(false);
    if (spawnFloatingText) {
      spawnFloatingText(this.position.clone().add(new THREE.Vector3(0, 2.1, 0)), `-${Math.round(amount)} HP`, '#ff4d6d');
    }

    // Auto-emergency Dorayaki snack if Doraemon drops to 0 HP while holding Dorayaki!
    if (this.hp <= 0 && this.dorayaki > 0) {
      this.dorayaki -= 1;
      this.hp = 65;
      this.energy = Math.min(this.maxEnergy, this.energy + 50);
      if (spawnFloatingText) {
        spawnFloatingText(this.position.clone().add(new THREE.Vector3(0, 2.6, 0)), 'AUTO DORAYAKI REVIVE! 🥞', '#ffd426');
      }
    } else if (this.hp <= 0) {
      // Respawn safely at Sanctuary Campfire
      this.hp = this.maxHp;
      this.energy = this.maxEnergy;
      this.isFlying = false;
      this.position.set(0, this.world.getTerrainHeight(0, 6), 6);
      this.velocity.set(0, 0, 0);
      if (spawnFloatingText) {
        spawnFloatingText(this.position.clone().add(new THREE.Vector3(0, 2.4, 0)), 'Returned to Sanctuary ✨', '#38e8ff');
      }
    }
  }

  getMuzzleWorldPos(rightHand = true) {
    const offset = new THREE.Vector3(rightHand ? -0.48 : 0.48, 1.15, 0.75);
    offset.applyAxisAngle(UP, this.heading);
    return this.position.clone().add(offset);
  }

  update(dt, elapsed, input, camYaw, camPitch) {
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.recoilTimer = Math.max(0, this.recoilTimer - dt);
    this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this.barrierCooldown = Math.max(0, this.barrierCooldown - dt);
    if (this.barrierTimer > 0) {
      this.barrierTimer = Math.max(0, this.barrierTimer - dt);
      this.barrierMesh.visible = true;
      this.barrierMesh.rotation.y += dt * 1.8;
      this.barrierMesh.scale.setScalar(1.0 + Math.sin(elapsed * 8.0) * 0.04);
    } else {
      this.barrierMesh.visible = false;
    }

    // Camera-relative horizontal basis
    const forwardFlat = new THREE.Vector3(Math.sin(camYaw), 0, Math.cos(camYaw)).normalize();
    const rightFlat = forwardFlat.clone().cross(UP).normalize();

    const moveInput = new THREE.Vector3();
    if (input.keys['KeyW'] || input.keys['ArrowUp']) moveInput.add(forwardFlat);
    if (input.keys['KeyS'] || input.keys['ArrowDown']) moveInput.sub(forwardFlat);
    if (input.keys['KeyD'] || input.keys['ArrowRight']) moveInput.add(rightFlat);
    if (input.keys['KeyA'] || input.keys['ArrowLeft']) moveInput.sub(rightFlat);

    const hasMove = moveInput.lengthSq() > 0.001;
    if (hasMove) moveInput.normalize();

    if (this.isFlying) {
      const targetSpeed = input.keys['ShiftLeft'] ? this.flySpeed * 1.32 : this.flySpeed;
      const desiredVelX = moveInput.x * targetSpeed;
      const desiredVelZ = moveInput.z * targetSpeed;
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, desiredVelX, Math.min(1, dt * 7.5));
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, desiredVelZ, Math.min(1, dt * 7.5));

      let climb = 0;
      if (input.keys['Space']) climb += 10.5;
      if (input.keys['KeyC'] || input.keys['ControlLeft']) climb -= 10.5;
      this.velocity.y = THREE.MathUtils.lerp(this.velocity.y, climb + Math.sin(elapsed * 3.2) * 0.45, Math.min(1, dt * 6.5));

      // Gentle flight energy consumption; cuts off gracefully if empty
      const drain = hasMove ? 3.8 : 1.5;
      this.energy = Math.max(0, this.energy - drain * dt);
      this.audio.setCopterActive(true, Math.hypot(this.velocity.x, this.velocity.z) / this.flySpeed);
      if (this.energy <= 0.2) {
        this.isFlying = false;
        this.audio.setCopterActive(false);
      }
    } else {
      const speed = input.keys['ShiftLeft'] ? this.sprintSpeed : this.walkSpeed;
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, moveInput.x * speed, Math.min(1, dt * 11.0));
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, moveInput.z * speed, Math.min(1, dt * 11.0));

      // Gravity
      this.velocity.y -= 26.0 * dt;

      // Energy regeneration on ground/walk
      if (!this.isShrinkFiring) {
        this.energy = Math.min(this.maxEnergy, this.energy + 16.5 * dt);
      }
    }

    // Integrate position
    this.position.addScaledVector(this.velocity, dt);

    // Keep inside valley boundary
    const maxBound = 162;
    const radial = Math.hypot(this.position.x, this.position.z);
    if (radial > maxBound) {
      const clampScale = maxBound / radial;
      this.position.x *= clampScale;
      this.position.z *= clampScale;
    }

    // Obstacle Cylinder Collisions (Trees, Pillars, Non-Shrunk Boulders)
    const playerRadius = 0.62;
    for (const col of this.world.colliders) {
      if (col.shrunk) continue;
      const groundAtCol = this.world.getTerrainHeight(col.x, col.z);
      if (this.position.y > groundAtCol + col.height) continue; // Flying cleanly over treetops!
      const dx = this.position.x - col.x;
      const dz = this.position.z - col.z;
      const distSq = dx * dx + dz * dz;
      const minR = playerRadius + col.r;
      if (distSq < minR * minR && distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = (minR - dist);
        this.position.x += (dx / dist) * push;
        this.position.z += (dz / dist) * push;
      }
    }

    // Terrain & Lake Surface Floor Check
    const terrainY = this.world.getTerrainHeight(this.position.x, this.position.z);
    const floorY = Math.max(terrainY, this.world.waterLevel - 0.15); // Buoyant water wading!
    if (this.position.y <= floorY) {
      this.position.y = floorY;
      if (this.velocity.y < 0) this.velocity.y = 0;
      this.onGround = !this.isFlying;
    } else {
      this.onGround = false;
    }

    // Character Facing Rotation:
    // Face aim direction when shooting/shrinking, otherwise smoothly turn toward movement direction
    const isAimingGadget = this.recoilTimer > 0.01 || this.isShrinkFiring || input.mouseDownLeft || input.mouseDownRight;
    let targetYaw = this.heading;
    if (isAimingGadget) {
      targetYaw = camYaw;
    } else if (hasMove) {
      targetYaw = Math.atan2(moveInput.x, moveInput.z);
    }
    // Shortest angular interpolation
    let diff = targetYaw - this.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.heading += diff * Math.min(1, dt * 13.0);

    this.group.position.copy(this.position);
    this.group.rotation.y = this.heading;

    // Ground shadow indicator directly on terrain beneath Doraemon
    this.groundIndicator.position.set(this.position.x, floorY + 0.04, this.position.z);
    const heightAboveGround = Math.max(0, this.position.y - floorY);
    const shadowScale = Math.max(0.35, 1.0 - heightAboveGround * 0.045);
    this.groundIndicator.scale.setScalar(shadowScale);

    this._animateRig(dt, elapsed, camPitch);
  }

  _animateRig(dt, elapsed, camPitch) {
    if (!this.rig.hips) return;

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    const speedNorm = Math.min(1.4, horizSpeed / this.walkSpeed);

    // 1. Take-Copter Pop-Out & High-RPM Blade Spin
    if (this.rig.copterRoot && this.rig.copterBlades) {
      if (this.isFlying) {
        this.rig.copterRoot.visible = true;
        const s = THREE.MathUtils.lerp(this.rig.copterRoot.scale.x, 1.0, Math.min(1, dt * 12));
        this.rig.copterRoot.scale.setScalar(s);
        this.rig.copterBlades.rotation.y += dt * 38.0;
        this.rotorBlurDisc.visible = true;
      } else {
        const s = THREE.MathUtils.lerp(this.rig.copterRoot.scale.x, 0.001, Math.min(1, dt * 12));
        this.rig.copterRoot.scale.setScalar(s);
        if (s < 0.05) this.rig.copterRoot.visible = false;
        this.rotorBlurDisc.visible = false;
      }
    }

    // 2. Hips, Legs, Head & Cape Procedural Animation
    if (this.isFlying) {
      // Superman/Doraemon forward aerial tilt!
      const forwardLean = Math.min(0.48, horizSpeed * 0.025);
      this.rig.hips.position.y = 0.82 + Math.sin(elapsed * 4.2) * 0.05;
      this.rig.hips.rotation.x = forwardLean;
      this.rig.head.rotation.x = -forwardLean * 0.65 - camPitch * 0.35;
      this.rig.legL.rotation.x = 0.28 + Math.sin(elapsed * 5.0) * 0.08;
      this.rig.legR.rotation.x = 0.34 - Math.sin(elapsed * 5.0) * 0.08;
      this.rig.cape.rotation.x = 0.55 + Math.sin(elapsed * 14.0) * 0.12;
    } else if (!this.onGround) {
      // Expressive Jump / Fall Pose
      this.rig.hips.rotation.x = THREE.MathUtils.lerp(this.rig.hips.rotation.x, -0.08, dt * 10);
      this.rig.legL.rotation.x = -0.35;
      this.rig.legR.rotation.x = 0.28;
      this.rig.cape.rotation.x = 0.45;
    } else if (horizSpeed > 0.45) {
      // Bouncy Doraemon Walk / Sprint Cycle
      this.animTime += dt * (7.5 + horizSpeed * 0.55);
      const swing = Math.sin(this.animTime) * Math.min(0.75, 0.45 * speedNorm);
      const bounce = Math.abs(Math.cos(this.animTime)) * 0.075 * speedNorm;

      this.rig.hips.position.y = 0.77 + bounce;
      this.rig.hips.rotation.x = Math.min(0.16, horizSpeed * 0.009);
      this.rig.hips.rotation.y = Math.sin(this.animTime) * 0.07;

      this.rig.legL.rotation.x = swing;
      this.rig.legR.rotation.x = -swing;
      this.rig.head.rotation.x = -camPitch * 0.25;
      this.rig.head.rotation.z = Math.sin(this.animTime * 0.5) * 0.04;
      this.rig.cape.rotation.x = 0.22 + speedNorm * 0.36 + Math.sin(this.animTime * 2.0) * 0.08;
    } else {
      // Cheerful Breathing Idle
      this.rig.hips.position.y = 0.77 + Math.sin(elapsed * 2.6) * 0.022;
      this.rig.hips.rotation.x = THREE.MathUtils.lerp(this.rig.hips.rotation.x, 0, dt * 8);
      this.rig.hips.rotation.y = THREE.MathUtils.lerp(this.rig.hips.rotation.y, 0, dt * 8);
      this.rig.legL.rotation.x = THREE.MathUtils.lerp(this.rig.legL.rotation.x, 0, dt * 10);
      this.rig.legR.rotation.x = THREE.MathUtils.lerp(this.rig.legR.rotation.x, 0, dt * 10);
      this.rig.head.rotation.y = Math.sin(elapsed * 1.1) * 0.08;
      this.rig.head.rotation.x = -camPitch * 0.25;
      this.rig.cape.rotation.x = 0.06 + Math.sin(elapsed * 2.2) * 0.04;
    }

    // 3. Arms & Active 4D Gadget Aiming / Recoil
    const baseSwing = this.onGround && horizSpeed > 0.45 ? Math.sin(this.animTime) * 0.52 * speedNorm : 0;

    // Right Arm (Air Cannon)
    if (this.rig.armR) {
      if (this.selectedSlot === 1 && (this.recoilTimer > 0 || horizSpeed < 12 || this.isFlying)) {
        const kick = this.recoilTimer > 0 ? Math.sin((this.recoilTimer / 0.22) * Math.PI) * 0.42 : 0;
        const aimAngle = -Math.PI * 0.5 - camPitch + kick;
        this.rig.armR.rotation.x = THREE.MathUtils.lerp(this.rig.armR.rotation.x, aimAngle, Math.min(1, dt * 16));
      } else {
        this.rig.armR.rotation.x = THREE.MathUtils.lerp(this.rig.armR.rotation.x, baseSwing, Math.min(1, dt * 10));
      }
    }

    // Left Arm (Small Light Shrink Ray)
    if (this.rig.armL) {
      if (this.isShrinkFiring || this.selectedSlot === 2) {
        const aimAngle = -Math.PI * 0.5 - camPitch;
        this.rig.armL.rotation.x = THREE.MathUtils.lerp(this.rig.armL.rotation.x, aimAngle, Math.min(1, dt * 16));
      } else {
        this.rig.armL.rotation.x = THREE.MathUtils.lerp(this.rig.armL.rotation.x, -baseSwing, Math.min(1, dt * 10));
      }
    }
  }
}
