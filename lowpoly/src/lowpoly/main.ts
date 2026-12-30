import { plainShaders } from './plain'; // has to be the first
import * as THREE from 'three';
import { CONFIG, loadConfig } from '../config';
import { FOLLOW, Follow } from '../follow';
import { MOVE, Motor } from '../motor';
import { Sound, type SoundKind } from '../sound';
import { Gun, GUNS, Projectiles } from '../weapons';
import { Ground, HALF, SEA, coverAt, groundAt, makeLand, surfaceAt } from './land';
import { Forest, Grass, air } from './plants';
import { bodyTriangles, human } from './human';
import { Chips, HAZE, SUN, World, buildHouse, makeSky, makeWater, placeRocks, placeTargets } from './world';

/** The low-poly test: a world of its own, with the movement, camera, character animation and weapons of the game. */
const $ = (id: string) => document.getElementById(id)!;
const say = async (text: string) => {
  $('loading').textContent = text;
  await new Promise((r) => setTimeout(r, 30));
};
void start();

async function start() {
  plainShaders();
  loadConfig();
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.info.autoReset = false;
  $('app').append(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(FOLLOW.fov, 1, 0.1, 2400);
  scene.fog = new THREE.FogExp2(HAZE, 0.00105);
  const fit = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  fit();
  addEventListener('resize', fit);

  await say('Shaping the mountains…');
  makeLand();
  await say('Laying the ground…');
  const ground = new Ground(), world = new World();
  scene.add(ground.group);
  await say('Growing the trees…');
  const forest = new Forest(), grass = new Grass();
  for (const t of forest.trees) if (t.r) world.put({ kind: 'round', x: t.x, z: t.z, r: t.r, y0: t.y - 1, y1: t.y + t.high * 0.8 });
  scene.add(forest.group, grass.group);
  await say('Building the house…');
  const water = makeWater(), sky = makeSky(), targets = placeTargets(world), chips = new Chips();
  scene.add(placeRocks(world), buildHouse(world), targets.group, water.mesh, sky, chips.mesh);

  // ---------- light ----------
  const sun = new THREE.DirectionalLight(0xffe6c0, 3.2), REACH = 46;
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -REACH, right: REACH, top: REACH, bottom: -REACH, near: 1, far: 260 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target, new THREE.HemisphereLight(0xbdd4f0, 0x8a8262, 2.7));
  const flash = new THREE.PointLight(0xffb050, 0, 8, 1.5);
  scene.add(flash);
  /** Shadows follow in whole steps of their pixels, so that they don't flicker. */
  const shine = (at: THREE.Vector3) => {
    const step = (2 * REACH) / 4096, turn = new THREE.Matrix4().lookAt(SUN, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)), p = at.clone().applyMatrix4(turn.clone().invert());
    p.x = Math.round(p.x / step) * step;
    p.y = Math.round(p.y / step) * step;
    p.applyMatrix4(turn);
    sun.target.position.copy(p);
    sun.position.copy(p).addScaledVector(SUN, 130);
  };

  // ---------- the player: everything here is the game's own ----------
  await say('Getting dressed…');
  const level = world.asLevel(), motor = new Motor(level), follow = new Follow(level), player = human(), gun = new Gun(GUNS[0]), sound = new Sound();
  scene.add(player.root);
  const pos = player.root.position, c = CONFIG.characters.assault;
  motor.setRole(c.walk, c.speed, c.sprint, c.sprintTime, c.sprintReload, { start: c.climb, over: c.over / 100, up: c.up / 100 }, c.water, c.jump);
  const stand = (x: number, z: number) => {
    pos.set(x, world.groundAt(x, z, 0.23, 1000), z);
    motor.reset();
    follow.jump(pos);
  };
  stand(0, 2);
  follow.yaw = 2.75;
  follow.pitch = 0.1;
  player.yaw = follow.yaw;

  const splash = (p: THREE.Vector3, n: number) => chips.burst(p, new THREE.Vector3(0, 1.4, 0), new THREE.Color(0xcfe3ea), n);
  const shots = new Projectiles(scene, level, (h) => {
    const t = world.targetAt(h.point);
    if (t) {
      t.hit++;
      chips.burst(h.point, h.dir.clone().negate(), new THREE.Color(0xffc870), 7, false);
      sound.play('tick', { far: h.point.distanceTo(pos), size: 1.6, loud: 1.6 });
      if (t.hit >= 5 && t.down <= 0) t.down = 4;
      return;
    }
    const s = surfaceAt(h.point.x, h.point.z), soil = Math.abs(s.h - h.point.y) < 0.1, way = soil ? new THREE.Vector3(s.nx, s.ny, s.nz) : h.dir.clone().negate();
    chips.burst(h.point, way, soil ? new THREE.Color().setRGB(...coverAt(h.point.x, h.point.z, s.h, s.ny).color).multiplyScalar(0.8) : new THREE.Color(0x9a8468), 9);
  }, () => {}, () => {}, (p) => splash(p, 10));

  // ---------- input ----------
  const keys = new Set<string>(), mouse = new THREE.Vector2(), ask = { jump: false, shift: false, crawl: false };
  let firing = false;
  const show = () => {
    camera.fov = follow.on ? FOLLOW.fov : 42;
    camera.updateProjectionMatrix();
    air.open.value = follow.on ? 0.9 : 2.6;
    if (!follow.on && document.pointerLockElement) document.exitPointerLock();
  };
  show();
  addEventListener('keydown', (e) => {
    if (['Space', 'ControlLeft', 'KeyS', 'KeyD'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    keys.add(e.code);
    if (e.code === 'Space') ask.jump = true;
    if (e.code.startsWith('Shift')) ask.shift = true;
    if (e.code === 'KeyX' || e.code === 'KeyZ') ask.crawl = true;
    if (e.code === 'KeyR') gun.reload();
    if (e.code === 'KeyV') {
      follow.on = !follow.on;
      follow.jump(pos);
      show();
    }
    if (e.code === 'KeyH') document.body.classList.toggle('bare');
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => {
    keys.clear();
    firing = false;
  });
  renderer.domElement.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    if (follow.on && document.pointerLockElement !== renderer.domElement) {
      void Promise.resolve(renderer.domElement.requestPointerLock()).catch(() => {});
      return;
    }
    firing = true;
  });
  addEventListener('pointerup', () => (firing = false));
  addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('pointermove', (e) => {
    if (document.pointerLockElement) follow.look(e.movementX, e.movementY);
    mouse.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
  });

  // ---------- each picture ----------
  const raycaster = new THREE.Raycaster(), CENTRE = new THREE.Vector2(), aim = new THREE.Vector3(), muzzle = new THREE.Vector3(), focus = pos.clone(), above = new THREE.Vector3(0, Math.sin(1.047), Math.cos(1.047)).multiplyScalar(17);
  const kick = { jolt: 0, climb: 0, roll: 0 };
  const dot = document.createElement('div');
  dot.id = 'dot';
  document.body.append(dot);
  const heard = (kind: SoundKind, loud: number, size = 1) => sound.play(kind, { loud, size, who: 'me' });
  let turning = 0;
  const step = (dt: number, making = 1) => {
    air.time.value += dt;
    water.time.value += dt;
    const mv = new THREE.Vector2(Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft')), Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp')));
    if (mv.lengthSq()) mv.normalize();
    if (follow.on) follow.steer(mv);
    motor.crouch = keys.has('ControlLeft') || keys.has('KeyC');
    motor.run = keys.has('ShiftLeft') || keys.has('ShiftRight');
    if (ask.crawl) motor.crawl = !motor.crawl;
    if (ask.jump) motor.jump(pos, mv.lengthSq() ? mv : new THREE.Vector2(Math.sin(player.yaw), Math.cos(player.yaw)));
    if (motor.gathering) player.gather(dt);
    if (ask.shift) motor.shift(pos);
    ask.jump = ask.shift = ask.crawl = false;
    const falling = motor.vy;
    motor.update(dt, pos, mv);
    if (falling < -3 && motor.grounded && pos.y < SEA - 0.05) splash(new THREE.Vector3(pos.x, SEA, pos.z), 40);
    player.stepOffset -= motor.stepped;
    const moving = !motor.helpless && (mv.lengthSq() > 0 || motor.vel.length() > 0.3), { climbing, dip, down, swimming: swim } = motor, hands = !climbing && !motor.helpless && !swim;

    if (follow.on) {
      follow.place(camera, pos, motor.low, !motor.grounded, dt);
      player.root.visible = follow.away > 0.8;
      raycaster.setFromCamera(CENTRE, camera);
    } else {
      player.root.visible = true;
      raycaster.setFromCamera(mouse, camera);
    }
    const { origin, direction } = raycaster.ray;
    if (follow.on) origin.addScaledVector(direction, Math.max(0, pos.clone().setY(pos.y + 1).sub(origin).dot(direction)) + 0.5);
    aim.copy(origin).addScaledVector(direction, Math.min(200, level.raycastStatic(origin, direction, 200)));
    turning = player.turnTo(dip ? Math.atan2(dip.dir.x, dip.dir.y) : climbing ? Math.atan2(climbing.climb.to.x - climbing.climb.from.x, climbing.climb.to.z - climbing.climb.from.z) : swim ? (mv.lengthSq() ? Math.atan2(mv.x, mv.y) : player.yaw) : Math.atan2(aim.x - pos.x, aim.z - pos.z), dt);
    player.target = aim;
    player.reload = gun.reloading && hands ? 1 - gun.reloadLeft / gun.spec.reloadTime : null;
    const lie = motor.low === 2, tilt = (k: number) => THREE.MathUtils.clamp(groundAt(pos.x + Math.sin(player.yaw) * 0.7 * k, pos.z + Math.cos(player.yaw) * 0.7 * k) - pos.y, -0.7, 0.7);
    player.animate(dt, { climbing, down, dip, swim, moving, air: !motor.grounded && !motor.swims(pos), sprint: motor.sprinting, fire: hands && firing, low: motor.low, slope: lie ? Math.atan2(tilt(1) - tilt(-1), 1.4) : 0 });
    if (player.footfall) {
      const wet = pos.y < SEA - 0.05, s = surfaceAt(pos.x, pos.z), onSoil = pos.y - s.h < 0.12;
      heard(wet ? 'water' : !onSoil ? 'hard' : coverAt(pos.x, pos.z, s.h, s.ny).grass > 0.5 ? 'grass' : 'hard', player.footfall, player.footfall > 1.5 ? 1.5 : 1);
    }
    if (player.splash) heard(player.splash.kind, player.splash.loud, player.splash.size ?? 1);
    player.muzzle(muzzle);
    const n = gun.update(hands ? dt : 0, firing && hands && turning < 0.7 && player.ready);
    for (let i = 0; i < n; i++) {
      shots.fire(gun.spec, muzzle, aim, true, gun.spec.spreadDeg);
      sound.play('rifle', { who: 'me', wait: (i * 60) / gun.spec.rpm });
    }
    if (n) {
      flash.position.copy(muzzle);
      flash.intensity = 9;
      player.kick = 1;
      player.recoil = gun.spec.recoil;
      kick.jolt = Math.min(kick.jolt + gun.spec.recoil, 1.6 * gun.spec.recoil);
      kick.climb = Math.min(kick.climb + 0.22 * gun.spec.recoil, 1.2 * gun.spec.recoil);
      kick.roll = (Math.random() - 0.5) * 2 * gun.spec.recoil;
    }
    flash.intensity *= Math.max(0, 1 - dt * 30);
    shots.update(dt);
    chips.update(dt);
    for (const t of targets.all) {
      if (t.down > 0 && (t.down -= dt) <= 0) t.hit = 0;
      t.mesh.rotation.z = THREE.MathUtils.damp(t.mesh.rotation.z, t.down > 0 ? 1.5 : 0, 9, dt);
    }

    if (!follow.on) {
      const lead = new THREE.Vector3(aim.x - pos.x, 0, aim.z - pos.z).multiplyScalar(0.22).clampLength(0, 4);
      focus.lerp(pos.clone().add(lead), 1 - Math.exp(-6 * dt));
      camera.position.copy(focus).add(above);
      camera.up.set(0, 1, 0);
      camera.lookAt(focus);
    }
    camera.rotateX(follow.on ? kick.jolt * 0.024 + kick.climb * 0.034 : 0);
    camera.rotateZ(kick.roll * 0.012);
    kick.jolt *= Math.exp(-15 * dt);
    kick.climb *= Math.exp(-3.5 * dt);
    kick.roll *= Math.exp(-12 * dt);
    camera.updateMatrixWorld();
    draw(making);
  };
  const draw = (making = 1) => {
    air.me.value.copy(pos);
    sky.position.set(camera.position.x, 0, camera.position.z);
    const ahead = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
    shine(pos.clone().addScaledVector(ahead, follow.on ? 26 : 0));
    ground.update(camera.position, making > 1 ? 60000 : 1.5);
    grass.update(follow.on ? camera.position : pos, making);
    forest.update(camera, pos);
    renderer.info.reset();
    renderer.render(scene, camera);
  };

  // ---------- numbers ----------
  let frames = 0, since = performance.now(), last = since;
  const numbers = () => {
    const now = performance.now();
    frames++;
    if (now - since < 500) return;
    const { triangles, calls } = renderer.info.render;
    $('stats').textContent = `${Math.round((frames * 1000) / (now - since))} fps · ${(triangles / 1e6).toFixed(2)} million triangles · ${calls} draw calls`;
    frames = 0;
    since = now;
  };
  const hud = () => {
    $('ammo').textContent = gun.reloading ? 'Reloading…' : `${gun.ammo} / ${gun.spec.magazine}`;
    $('sprint').textContent = motor.sprinting ? 'Sprinting' : motor.sprintCd > 0 ? `Sprint in ${motor.sprintCd.toFixed(1)} s` : 'Sprint ready';
    dot.style.display = follow.on ? '' : 'none';
  };
  await say('Preparing the picture…');
  step(0.001, 1000);
  (window as unknown as { lowpoly: object }).lowpoly = { THREE, renderer, scene, camera, step, draw, keys, player, motor, follow, forest, grass, ground, world, gun, aim, stand, ask, groundAt, MOVE, HALF, sun, bodyTriangles, fire: (on: boolean) => (firing = on), hold: false };
  $('loading').remove();
  const frame = () => {
    requestAnimationFrame(frame);
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if ((window as unknown as { lowpoly: { hold: boolean } }).lowpoly.hold) return;
    step(dt);
    hud();
    numbers();
  };
  frame();
}
