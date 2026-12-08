// Pedestrians: little low-poly citizens who wander the sidewalks and flee from
// trouble. Foot cops reuse the same body and run after the player to catch
// them (police.js decides the bust). Kid version: there are no weapons and
// nobody gets hurt — a car that bumps someone makes them hop clear and run.
import * as THREE from 'three';
import { pick, chance, range } from './rng.js';

const SKIN = [0xd9a98c, 0xc48a66, 0x8a5a3a, 0xefc9a8, 0x6e4428];
const SHIRT = [0x3e6bb0, 0xb0413e, 0x4a7a4a, 0x8a7d5c, 0x7d5a96, 0xd8d5cc, 0x2f3438, 0xc7683a];
const PANTS = [0x2b3540, 0x4a4238, 0x33383e, 0x5a4a6a, 0x704a3a];

let pedId = 0;

export class Ped {
  constructor(world, x, z, kind = 'civilian') {
    this.id = pedId++;
    this.world = world;
    this.kind = kind;            // civilian | cop | vip
    this.pos = new THREE.Vector3(x, 0, z);
    this.heading = Math.random() * Math.PI * 2;
    this.state = 'walk';         // walk | idle | flee | hostile | downed
    this.hp = kind === 'cop' ? world.cfg.COP_HP : world.cfg.PED_HP;
    this.speed = 0;
    this.target = null;
    this.stateT = 0;
    this.downT = 0;
    this.hop = 0;                // > 0 while hopping out of a car's way
    this.bumpT = 0;              // one reaction per bump
    this.walkPhase = Math.random() * 10;
    this.buildMesh();
  }

  buildMesh() {
    const g = new THREE.Group();
    const rng = Math.random;
    const skin = pick(rng, SKIN);
    const shirt = this.kind === 'cop' ? 0x24344d
      : this.kind === 'gang' ? pick(rng, [0x5a2222, 0x3a2a1a, 0x222222])
      : this.kind === 'vip' ? 0x555c66
      : pick(rng, SHIRT);
    const pants = this.kind === 'cop' ? 0x1c2733 : pick(rng, PANTS);

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.28),
      new THREE.MeshLambertMaterial({ color: shirt }));
    torso.position.y = 1.06;
    torso.castShadow = true;

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 7),
      new THREE.MeshLambertMaterial({ color: skin }));
    head.position.y = 1.56;

    this.legL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.76, 0.18),
      new THREE.MeshLambertMaterial({ color: pants }));
    this.legL.position.set(-0.12, 0.38, 0);
    this.legR = this.legL.clone();
    this.legR.position.x = 0.12;

    this.armL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.55, 0.14),
      new THREE.MeshLambertMaterial({ color: shirt }));
    this.armL.position.set(-0.30, 1.08, 0);
    this.armR = this.armL.clone();
    this.armR.position.x = 0.30;

    g.add(torso, head, this.legL, this.legR, this.armL, this.armR);

    if (this.kind === 'cop') {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.19, 0.1, 8),
        new THREE.MeshLambertMaterial({ color: 0x1c2733 }));
      cap.position.y = 1.7;
      g.add(cap);
    }
    g.position.copy(this.pos);
    this.mesh = g;
    this.world.scene.add(g);
  }

  update(dt) {
    const w = this.world;
    this.stateT -= dt;
    if (this.bumpT > 0) this.bumpT -= dt;

    if (this.state === 'downed') {
      this.downT -= dt;
      this.mesh.rotation.x = -Math.PI / 2;
      this.mesh.position.y = 0.25;
      if (this.downT <= 0) this.remove = true;
      return;
    }

    if (this.state === 'idle' && this.stateT <= 0) this.setWalk();

    if (this.state === 'walk') {
      this.speed = 1.4;
      if (!this.target || this.stateT <= 0) this.newWanderTarget();
    } else if (this.state === 'flee') {
      this.speed = 4.6;
      if (this.stateT <= 0) this.setWalk();
    } else if (this.state === 'hostile') {
      this.updateHostile(dt);
    }

    // steer toward target
    if (this.target && this.speed > 0) {
      const dx = this.target.x - this.pos.x, dz = this.target.z - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 1 && this.state === 'walk') {
        this.state = chance(Math.random, 0.3) ? 'idle' : 'walk';
        this.stateT = this.state === 'idle' ? range(Math.random, 1, 4) : 0;
        this.target = null;
      } else if (d > 0.01) {
        const wantH = Math.atan2(dx, dz);
        let dh = wantH - this.heading;
        while (dh > Math.PI) dh -= Math.PI * 2;
        while (dh < -Math.PI) dh += Math.PI * 2;
        this.heading += Math.max(-6 * dt, Math.min(6 * dt, dh));
      }
    }

    if (this.speed > 0) {
      const nx = this.pos.x + Math.sin(this.heading) * this.speed * dt;
      const nz = this.pos.z + Math.cos(this.heading) * this.speed * dt;
      const fixed = w.city.collideCircle(nx, nz, 0.35);
      this.pos.x = fixed.x; this.pos.z = fixed.z;
    }

    // walk-cycle: swing limbs
    this.walkPhase += dt * this.speed * 2.4;
    const s = Math.sin(this.walkPhase) * Math.min(1, this.speed / 3) * 0.6;
    this.legL.rotation.x = s; this.legR.rotation.x = -s;
    this.armL.rotation.x = -s * 0.8; this.armR.rotation.x = s * 0.8;

    this.mesh.position.copy(this.pos);
    if (this.hop > 0) {
      this.hop = Math.max(0, this.hop - dt);
      this.mesh.position.y = Math.sin(this.hop / 0.5 * Math.PI) * 0.9;
    }
    this.mesh.rotation.y = this.heading;
  }

  // a foot cop runs straight for the player; standing next to you while you
  // are slow is what busts you (police.js)
  updateHostile() {
    const t = this.world.player.pos;
    const dx = t.x - this.pos.x, dz = t.z - this.pos.z;
    if (Math.hypot(dx, dz) > 1.2) {
      this.target = { x: t.x, z: t.z };
      this.speed = this.world.cfg.COP_RUN;
    } else {
      this.target = null;
      this.speed = 0;
      this.heading = Math.atan2(dx, dz);
    }
  }

  flee(fromPos) {
    if (this.state === 'downed' || this.kind === 'cop') return;
    this.state = 'flee';
    this.stateT = range(Math.random, 4, 7);
    const dx = this.pos.x - fromPos.x, dz = this.pos.z - fromPos.z;
    const d = Math.hypot(dx, dz) || 1;
    this.target = { x: this.pos.x + dx / d * 40, z: this.pos.z + dz / d * 40 };
  }

  setWalk() { this.state = 'walk'; this.target = null; this.stateT = 0; }

  newWanderTarget() {
    const w = this.world;
    const p = w.city.randomSidewalkPoint(Math.random, { from: this.pos, min: 8, max: 40 });
    this.target = p;
    this.stateT = 20;
  }

  dispose() { this.world.scene.remove(this.mesh); }
}

export class Peds {
  constructor(world) {
    this.world = world;
    this.list = [];
  }

  update(dt) {
    const { cfg, player } = this.world;
    // keep the streets populated around the player
    if ((this.spawnT = (this.spawnT || 0) - dt) <= 0) {
      this.spawnT = 0.3;
      const civilians = this.list.filter((p) => p.kind === 'civilian').length;
      if (civilians < cfg.PED_MAX) {
        const p = this.world.city.randomSidewalkPoint(Math.random,
          { from: player.pos, min: cfg.PED_SPAWN_R[0], max: cfg.PED_SPAWN_R[1] });
        this.list.push(new Ped(this.world, p.x, p.z));
      }
    }

    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.update(dt);
      const d = Math.hypot(p.pos.x - player.pos.x, p.pos.z - player.pos.z);
      if (p.remove || (d > cfg.PED_DESPAWN_R && p.kind === 'civilian')) {
        p.dispose();
        this.list.splice(i, 1);
      }
    }

    // cars bumping peds: nobody gets hurt — they hop clear and run off.
    // Bumping someone with your own car still gets the police interested.
    for (const v of this.world.allVehicles()) {
      if (v.speed < 4 || v.wrecked) continue;
      for (const p of this.list) {
        if (p.state === 'downed') continue;
        const d = Math.hypot(p.pos.x - v.pos.x, p.pos.z - v.pos.z);
        if (d < v.radius + 0.4) {
          const dx = p.pos.x - v.pos.x, dz = p.pos.z - v.pos.z;
          const dd = Math.hypot(dx, dz) || 1;
          p.pos.x += dx / dd * 2.2; p.pos.z += dz / dd * 2.2;
          p.flee(v.pos);
          if (p.bumpT > 0) continue;
          p.bumpT = 1;
          p.hop = 0.5;
          this.world.audio.impact(0.25);
          if (v.driver === 'player')
            this.world.police.addHeat(p.kind === 'cop' ? 10 : this.world.cfg.PED_BUMP_HEAT);
        }
      }
    }
  }

  anyNear(x, z, r) {
    for (const p of this.list)
      if (p.state !== 'downed' && Math.hypot(p.pos.x - x, p.pos.z - z) < r) return true;
    return false;
  }

  blast(pos, radius) { // a car going bang scares people away; it hurts nobody
    for (const p of this.list)
      if (Math.hypot(p.pos.x - pos.x, p.pos.z - pos.z) < radius * 4) p.flee(pos);
  }

  panic(pos, radius = 26) {
    for (const p of this.list) {
      if (Math.hypot(p.pos.x - pos.x, p.pos.z - pos.z) < radius) p.flee(pos);
    }
  }

  spawnFleeing(x, z, fromPos) {
    const p = new Ped(this.world, x, z);
    p.flee(fromPos);
    this.list.push(p);
    return p;
  }

  spawnHostile(x, z, kind, target = 'player') {
    const p = new Ped(this.world, x, z, kind);
    p.state = 'hostile';
    p.hostileTarget = target;
    this.list.push(p);
    return p;
  }

  spawnVIP(x, z) { // mission NPC (a taxi passenger)
    const p = new Ped(this.world, x, z, 'vip');
    this.list.push(p);
    return p;
  }
}
