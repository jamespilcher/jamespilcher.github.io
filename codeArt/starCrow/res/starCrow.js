import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
import { meteorRoar, meteorBoom, gooseHonk, setSound, soundRunning } from './ambience.js';
import { setIcon } from './icons.js';

// ------------------------------------------------------------------ setup

const wrap = document.getElementById('sky');
const canvas = document.getElementById('skyCanvas');
const gyroButton = document.getElementById('gyroButton');
const hint = document.getElementById('hint');

// css pixels per rendered pixel: the whole scene renders tiny and gets scaled up
const PIXEL = 3;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
renderer.setPixelRatio(1);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 1000);
// on a little rise: higher than standing, still below the treetops
camera.position.set(0, 3, 0);
camera.rotation.order = 'YXZ';

function resize() {
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    renderer.setSize(Math.max(1, Math.round(w / PIXEL)), Math.max(1, Math.round(h / PIXEL)), false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(wrap);
resize();

// flat cards that face the spot you stand on. three's own sprites stay flat
// to the screen, so they tilt and swing about as you look around; these stay
// put in the world, and since you never move they always look right on.
// Upright ones (trees) only turn round, so they never lean
const cards = [];
const cardShape = new THREE.PlaneGeometry(1, 1);

function card(material, { upright = false } = {}) {
    const mesh = new THREE.Mesh(cardShape, material);
    mesh.userData.upright = upright;
    cards.push(mesh);
    return mesh;
}

function faceCards() {
    for (const one of cards) {
        if (!one.visible) {
            continue;
        }
        if (one.userData.upright) {
            one.lookAt(camera.position.x, one.position.y, camera.position.z);
        } else {
            one.lookAt(camera.position);
        }
    }
}

const SKY_RADIUS = 400;

// a direction from elevation (up from the horizon) and azimuth, in radians
function direction(elevation, azimuth) {
    return new THREE.Vector3(
        Math.cos(elevation) * Math.sin(azimuth),
        Math.sin(elevation),
        -Math.cos(elevation) * Math.cos(azimuth)
    );
}

function randomDirection() {
    const v = new THREE.Vector3(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
    return v.lengthSq() > 1e-6 ? v.normalize() : new THREE.Vector3(0, 1, 0);
}

function gaussian() {
    return Math.sqrt(-2 * Math.log(Math.random() + 1e-9)) * Math.cos(2 * Math.PI * Math.random());
}

// ------------------------------------------------------------------ sky

let skyDome;
{
    const geometry = new THREE.SphereGeometry(SKY_RADIUS + 50, 32, 16);
    const top = new THREE.Color('#03040d');
    const middle = new THREE.Color('#0b0f2e');
    const horizon = new THREE.Color('#2a2150');
    const colors = [];
    const position = geometry.attributes.position;
    const c = new THREE.Color();
    for (let i = 0; i < position.count; i++) {
        const t = position.getY(i) / (SKY_RADIUS + 50);
        if (t < 0.15) {
            c.copy(horizon).lerp(middle, Math.max(0, t) / 0.15);
        } else {
            c.copy(middle).lerp(top, Math.min(1, (t - 0.15) / 0.6));
        }
        colors.push(c.r, c.g, c.b);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    skyDome = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
        vertexColors: true, side: THREE.BackSide, depthWrite: false,
    }));
    scene.add(skyDome);
}

// ------------------------------------------------------------------ stars

// how much bigger points draw when zoomed in, so stars magnify with everything else
const pointScale = { value: 1 };

// square points that twinkle: at this resolution every star is one crisp pixel
const pointMaterial = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, pointScale },
    vertexShader: `
        attribute float size;
        attribute float phase;
        attribute vec3 tint;
        uniform float time;
        uniform float pointScale;
        varying vec3 vTint;
        void main() {
            float twinkle = 0.8 + 0.2 * sin(time * (0.6 + phase) + phase * 40.0);
            vTint = tint * twinkle;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            // whole pixels only, so stars stay crisp squares
            gl_PointSize = floor(size * pointScale + 0.5);
        }`,
    fragmentShader: `
        varying vec3 vTint;
        void main() {
            gl_FragColor = vec4(vTint, 1.0);
        }`,
    // stars only ever add light, so faint ones can't show up darker than the
    // glow near the horizon
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
});

function makePoints(stars) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(stars.flatMap(s => s.position.toArray()), 3));
    geometry.setAttribute('tint', new THREE.Float32BufferAttribute(stars.flatMap(s => s.tint.toArray()), 3));
    geometry.setAttribute('size', new THREE.Float32BufferAttribute(stars.map(s => s.size), 1));
    geometry.setAttribute('phase', new THREE.Float32BufferAttribute(stars.map(() => Math.random() * 3), 1));
    return new THREE.Points(geometry, pointMaterial);
}

const starTints = ['#ffffff', '#cfdcff', '#ffe9c4', '#ffd2b0', '#bcd0ff'].map(c => new THREE.Color(c));

// the sky turns around the pole star, one turn an hour
const LATITUDE = THREE.MathUtils.degToRad(52);
const poleAxis = direction(LATITUDE, Math.PI);
const starSphere = new THREE.Group();
scene.add(starSphere);

{
    const stars = [];
    for (let i = 0; i < 2600; i++) {
        const brightness = Math.pow(Math.random(), 3);
        const tint = starTints[Math.floor(Math.random() * starTints.length)].clone()
            .multiplyScalar(0.25 + 0.75 * brightness);
        stars.push({
            position: randomDirection().multiplyScalar(SKY_RADIUS),
            tint,
            size: brightness > 0.92 ? 2 : 1,
        });
    }

    // the milky way: a faint, dense band around a tilted great circle
    const bandTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(1.1, 0.4, 0.3));
    const glow = new THREE.Color('#9fa8e0');
    for (let i = 0; i < 7000; i++) {
        const along = Math.random() * Math.PI * 2;
        const across = gaussian() * 0.13;
        const v = new THREE.Vector3(Math.cos(along) * Math.cos(across), Math.sin(across), Math.sin(along) * Math.cos(across))
            .applyQuaternion(bandTilt);
        stars.push({
            position: v.multiplyScalar(SKY_RADIUS),
            tint: glow.clone().multiplyScalar(0.08 + Math.random() * 0.22),
            size: 1,
        });
    }

    // the pole star sits on the axis, so it's the one star that never moves
    stars.push({ position: poleAxis.clone().multiplyScalar(SKY_RADIUS), tint: new THREE.Color('#ffffff'), size: 3 });

    starSphere.add(makePoints(stars));
}

// ------------------------------------------------------------------ the moon (it's me)

{
    const texture = new THREE.TextureLoader().load('../../res/jim.png');
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.colorSpace = THREE.SRGBColorSpace;
    const moon = card(new THREE.MeshBasicMaterial({ map: texture, color: '#e8ecff', transparent: true, depthWrite: false }));
    moon.position.copy(direction(THREE.MathUtils.degToRad(24), THREE.MathUtils.degToRad(165))).multiplyScalar(SKY_RADIUS - 20);
    moon.scale.setScalar(34);
    scene.add(moon);
}

// ------------------------------------------------------------------ sparks

// one pool of square glowing points for everything that burns: meteor trails,
// flying debris, embers. Each one fades out, the hot ones cooling to red
const SPARKS = 900;
const sparkPositions = new Float32Array(SPARKS * 3);
const sparkTints = new Float32Array(SPARKS * 3);
const sparkSizes = new Float32Array(SPARKS);
const sparkGeometry = new THREE.BufferGeometry();
sparkGeometry.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3));
sparkGeometry.setAttribute('tint', new THREE.BufferAttribute(sparkTints, 3));
sparkGeometry.setAttribute('size', new THREE.BufferAttribute(sparkSizes, 1));
const sparkPoints = new THREE.Points(sparkGeometry, new THREE.ShaderMaterial({
    uniforms: { pointScale },
    vertexShader: `
        attribute float size;
        attribute vec3 tint;
        uniform float pointScale;
        varying vec3 vTint;
        void main() {
            vTint = tint;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = size > 0.0 ? max(1.0, floor(size * pointScale + 0.5)) : 0.0;
        }`,
    fragmentShader: `
        varying vec3 vTint;
        void main() {
            gl_FragColor = vec4(vTint, 1.0);
        }`,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
}));
sparkPoints.frustumCulled = false;
scene.add(sparkPoints);

const sparkList = Array.from({ length: SPARKS }, () => ({
    alive: false, position: new THREE.Vector3(), velocity: new THREE.Vector3(), color: new THREE.Color(),
    age: 0, life: 1, size: 1, gravity: 0, drag: 0, cools: false,
}));
let sparkCursor = 0;
const EMBER = new THREE.Color('#ff2a08');
const sparkColor = new THREE.Color();

function spark(position, velocity, color, life, size, { gravity = 0, drag = 0, cools = false } = {}) {
    // reuses the oldest spark once they're all in use
    const one = sparkList[sparkCursor];
    sparkCursor = (sparkCursor + 1) % SPARKS;
    Object.assign(one, { alive: true, age: 0, life, size, gravity, drag, cools });
    one.position.copy(position);
    one.velocity.copy(velocity);
    one.color.set(color);
}

function updateSparks(dt) {
    sparkList.forEach((one, i) => {
        if (one.alive) {
            one.age += dt;
            one.alive = one.age < one.life;
        }
        if (!one.alive) {
            // tucked away under the ground
            sparkPositions[i * 3 + 1] = -1000;
            sparkSizes[i] = 0;
            return;
        }
        one.velocity.y -= one.gravity * dt;
        one.velocity.multiplyScalar(Math.max(0, 1 - one.drag * dt));
        one.position.addScaledVector(one.velocity, dt);
        const left = 1 - one.age / one.life;
        sparkColor.copy(one.color);
        if (one.cools) {
            sparkColor.lerp(EMBER, 1 - left);
        }
        sparkColor.multiplyScalar(left);
        one.position.toArray(sparkPositions, i * 3);
        sparkColor.toArray(sparkTints, i * 3);
        sparkSizes[i] = one.size;
    });
    sparkGeometry.attributes.position.needsUpdate = true;
    sparkGeometry.attributes.tint.needsUpdate = true;
    sparkGeometry.attributes.size.needsUpdate = true;
}

// ------------------------------------------------------------------ shooting stars

// a streak that's brightest at the head and fades away down its tail.
// A few of them, so a shower can have several going at once
const TRAIL_POINTS = 16;
const streaks = Array.from({ length: 8 }, () => {
    const line = new THREE.Line(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    line.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_POINTS * 3), 3));
    line.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL_POINTS * 3), 3));
    line.frustumCulled = false;
    line.visible = false;
    scene.add(line);
    return { line, flight: null };
});
// mostly white, sometimes a green or orange one
const meteorTints = ['#ffffff', '#ffffff', '#d6e4ff', '#b8ffd2', '#ffd49a'];
let nextShootingStar = 3;
const trailPoint = new THREE.Vector3();
const trailColor = new THREE.Color();

function launchStreak(born, start, heading, tint) {
    const free = streaks.find(streak => !streak.flight);
    if (!free) {
        return;
    }
    free.flight = {
        born,
        start: start.clone().multiplyScalar(SKY_RADIUS - 10),
        // all sorts: short quick flicks to long slow streaks
        heading: heading.clone().multiplyScalar(100 + Math.random() * 180),
        tint,
        length: 0.1 + Math.pow(Math.random(), 1.5) * 0.65,
        duration: 0.5 + Math.random() * 1.1,
        // now and then a bright one that throws off more, bigger sparks
        bright: Math.random() < 0.2,
    };
}

function launchShootingStars(now) {
    const start = direction(THREE.MathUtils.degToRad(25 + Math.random() * 50), Math.random() * Math.PI * 2);
    const heading = new THREE.Vector3().crossVectors(start, randomDirection()).normalize();
    const tint = new THREE.Color(meteorTints[Math.floor(Math.random() * meteorTints.length)]);
    if (Math.random() < 0.25) {
        // a little shower: a few at once, all coming from the same bit of sky
        const count = 3 + Math.floor(Math.random() * 4);
        for (let i = 0; i < count; i++) {
            const nearby = start.clone().addScaledVector(randomDirection(), 0.12).normalize();
            const sameWay = heading.clone().addScaledVector(randomDirection(), 0.15).normalize();
            launchStreak(now + Math.random() * 1.8, nearby, sameWay, tint);
        }
    } else {
        launchStreak(now, start, heading, tint);
    }
}

function updateShootingStars(now) {
    if (now > nextShootingStar) {
        launchShootingStars(now);
        nextShootingStar = now + 2 + Math.random() * 7;
    }
    streaks.forEach(streak => {
        const flight = streak.flight;
        if (!flight || now < flight.born) {
            return;
        }
        const age = (now - flight.born) / flight.duration;
        if (age > 1) {
            streak.flight = null;
            streak.line.visible = false;
            return;
        }
        const fade = Math.sin(age * Math.PI);
        const positions = streak.line.geometry.attributes.position;
        const colors = streak.line.geometry.attributes.color;
        for (let i = 0; i < TRAIL_POINTS; i++) {
            const along = i / (TRAIL_POINTS - 1); // 0 at the tail, 1 at the head
            trailPoint.copy(flight.start).addScaledVector(flight.heading, Math.max(0, age - flight.length * (1 - along)));
            positions.setXYZ(i, trailPoint.x, trailPoint.y, trailPoint.z);
            trailColor.copy(flight.tint).multiplyScalar(fade * along * along);
            colors.setXYZ(i, trailColor.r, trailColor.g, trailColor.b);
        }
        positions.needsUpdate = true;
        colors.needsUpdate = true;
        streak.line.visible = true;
        // a few sparks fall off the head
        if (Math.random() < (flight.bright ? 1.5 : 0.5) * fade) {
            spark(trailPoint, randomDirection().multiplyScalar(2), flight.tint, flight.bright ? 1 : 0.6, flight.bright && Math.random() < 0.4 ? 2 : 1, { cools: true });
        }
    });
}

// ------------------------------------------------------------------ the big one

// every minute or two a huge meteor comes roaring down, crashes somewhere out
// past the hills and goes up in a fireball

// a dithered pixel blob, tinted per use: meteor head, fireball, smoke
const glowTexture = (() => {
    const size = 32;
    const canvas2d = document.createElement('canvas');
    canvas2d.width = canvas2d.height = size;
    const context = canvas2d.getContext('2d');
    const image = context.createImageData(size, size);
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const r = Math.hypot((x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1);
            const strength = Math.max(0, 1 - r);
            const solid = Math.min(1, strength * 2.2) > (bayer[(y % 4) * 4 + (x % 4)] + 0.5) / 16;
            const i = (y * size + x) * 4;
            const light = 255 * (0.45 + 0.55 * strength);
            image.data.set([light, light, light, solid ? 255 : 0], i);
        }
    }
    context.putImageData(image, 0, 0);
    const texture = new THREE.CanvasTexture(canvas2d);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    return texture;
})();

function glowSprite(color, glowing = true) {
    const sprite = card(new THREE.MeshBasicMaterial({
        map: glowTexture, color, transparent: true, depthWrite: false,
        blending: glowing ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    sprite.visible = false;
    scene.add(sprite);
    return sprite;
}

const FIRE = ['#fff4d0', '#ffd060', '#ff8a30'];
const FIREBALL_HOT = new THREE.Color('#ffe08a');
const FIREBALL_COOL = new THREE.Color('#7a1606');
const WARM = new THREE.Color('#5a2410');
const FALL = 3.4; // seconds from first sight to impact
const SOUND_DELAY = 1.1; // the boom takes a moment to reach you
const AFTERMATH = 26; // seconds from impact until it's all burnt out

// every 25-45 seconds a volley: usually one big meteor, sometimes two in a
// row (30%), now and then three (10%). Each has its own fireball, smoke and glow
const bigOnes = Array.from({ length: 5 }, () => ({
    head: glowSprite('#fff2c8'),
    flash: glowSprite('#ffb070'),
    fireball: glowSprite('#ffb040'),
    core: glowSprite('#fff6d8'),
    afterglow: glowSprite('#ff4a12'),
    smoke: Array.from({ length: 10 }, () => glowSprite('#1d1726', false)),
    meteor: null,
}));
let comingSoon = []; // when the rest of this volley's meteors launch
let nextBig = 15 + Math.random() * 10;
// how spooked the birds are: the boom sets it to 1 and it fades away
let panic = 0;
let lastImpact = null;
let shake = 0;

// which way a point on the screen looks, from -1 to 1 across and up
function onScreen(x, y) {
    return new THREE.Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
}

// round the horizon, the angle direction() takes
function azimuthOf(v) {
    return Math.atan2(v.x, -v.z);
}

function launchVolley(now) {
    const roll = Math.random();
    const count = roll < 0.1 ? 3 : roll < 0.4 ? 2 : 1;
    let at = now;
    for (let i = 0; i < count; i++) {
        comingSoon.push(at);
        at += 1.2 + Math.random() * 2;
    }
    nextBig = now + 25 + Math.random() * 20;
}

function launchBig(now) {
    const free = bigOnes.find(one => !one.meteor);
    if (!free) {
        return;
    }
    const side = Math.random() < 0.5 ? -1 : 1;
    // it first lights up high on one side of your screen, and comes down
    // on the horizon towards the other side
    let start = onScreen(side * (0.35 + Math.random() * 0.45), 0.45 + Math.random() * 0.4);
    let impactAzimuth = azimuthOf(onScreen(-side * Math.random() * 0.5, 0));
    if (start.y < 0.12) {
        // looking at the ground: it can't start on screen, so it comes in just above the horizon in front of you
        impactAzimuth = -facing(look) + (Math.random() - 0.5) * 0.8;
        start = direction(THREE.MathUtils.degToRad(22 + Math.random() * 10), impactAzimuth + side * (0.55 + Math.random() * 0.35));
    }
    start.multiplyScalar(SKY_RADIUS - 20);
    const impact = direction(0, impactAzimuth).multiplyScalar(200 + Math.random() * 40);
    free.meteor = { born: now, start, impact, last: start.clone(), landed: null, boomed: false, puffs: 0 };
    meteorRoar(FALL);
}

function putAway(one) {
    [one.head, one.flash, one.fireball, one.core, one.afterglow, ...one.smoke].forEach(sprite => { sprite.visible = false; });
    one.meteor = null;
}

// moves one meteor along; gives back how much it's lighting up the land
function updateOneBig(one, now) {
    const big = one.meteor;
    const age = now - big.born;

    // coming down: speeding up, shedding a thick trail of sparks and leaving
    // a faint glowing train hanging in the sky
    if (age < FALL) {
        const p = Math.pow(age / FALL, 1.7);
        const head = new THREE.Vector3().lerpVectors(big.start, big.impact, p);
        const back = big.start.clone().sub(big.impact).normalize();
        one.head.visible = true;
        one.head.position.copy(head);
        one.head.scale.setScalar(10 + 12 * p);
        const steps = 8;
        for (let i = 0; i < steps; i++) {
            const at = new THREE.Vector3().lerpVectors(big.last, head, i / steps);
            const color = FIRE[i % FIRE.length];
            spark(at, back.clone().multiplyScalar(4 + Math.random() * 10).add(randomDirection().multiplyScalar(3)),
                color, 0.5 + Math.random() * 1.0, i % 4 === 0 ? 2 : 1, { drag: 1.5, cools: true });
            if (i % 2 === 0) {
                spark(at, randomDirection().multiplyScalar(0.4), '#4a5890', 4 + Math.random() * 3, 1);
            }
        }
        big.last.copy(head);
        return 0;
    }

    // impact!
    if (!big.landed) {
        big.landed = now;
        one.head.visible = false;
        for (let i = 0; i < 160; i++) {
            const out = randomDirection().setY(0).normalize().multiplyScalar(8 + Math.random() * 35);
            out.y = 20 + Math.random() * 55;
            spark(big.impact, out, FIRE[i % FIRE.length], 2 + Math.random() * 2.5, i % 5 === 0 ? 2 : 1, { gravity: 32, drag: 0.3, cools: true });
        }
    }
    const since = now - big.landed;
    if (!big.boomed && since > SOUND_DELAY) {
        big.boomed = true;
        shake = 1;
        meteorBoom();
        panic = 1;
        powerCut(now);
        lastImpact = big.impact.clone();
        // no little birds about? the boom scares a flock up out of the trees
        if (!swarm) {
            launchSwarm(now, big.impact);
        }
    }

    // a flash
    one.flash.visible = since < 0.9;
    one.flash.position.copy(big.impact).setY(10);
    one.flash.scale.setScalar(240);
    one.flash.material.opacity = Math.pow(Math.max(0, 1 - since / 0.9), 2);

    // the fireball: a white-hot core inside a ball that swells, rises and cools
    one.core.visible = since < 3.5;
    one.core.position.copy(big.impact).setY(6 + since * 6);
    one.core.scale.setScalar(26 * Math.min(1, since / 0.3) * (1 - since / 7));
    one.core.material.opacity = Math.max(0, 1 - since / 3.5);

    one.fireball.visible = since < 9;
    one.fireball.position.copy(big.impact).setY(8 + since * 7);
    one.fireball.scale.setScalar(50 * (1 - Math.exp(-since * 2.5)) + since * 3);
    const cooling = Math.min(1, since / 9);
    one.fireball.material.color.copy(FIREBALL_HOT).lerp(FIREBALL_COOL, Math.pow(cooling, 1.4));
    one.fireball.material.opacity = Math.pow(Math.max(0, 1 - cooling), 0.7);

    // a column of smoke drifting up
    if (big.puffs < one.smoke.length && since > 0.4 + big.puffs * 0.45) {
        const puff = one.smoke[big.puffs++];
        puff.visible = true;
        puff.userData = { born: now, drift: (Math.random() - 0.5) * 3 };
    }
    one.smoke.forEach(puff => {
        if (!puff.visible) {
            return;
        }
        const puffAge = now - puff.userData.born;
        puff.position.copy(big.impact).add(new THREE.Vector3(puff.userData.drift * puffAge, 8 + puffAge * 6, 0));
        puff.scale.setScalar(14 + puffAge * 5);
        puff.material.opacity = 0.8 * Math.max(0, 1 - puffAge / 14);
    });

    // and it smoulders on the horizon for a while, embers drifting up
    one.afterglow.visible = true;
    one.afterglow.position.copy(big.impact).setY(2);
    one.afterglow.scale.set(80, 20, 1);
    one.afterglow.material.opacity = Math.max(0, 1 - since / AFTERMATH) * (0.45 + 0.1 * Math.sin(now * 7) * Math.sin(now * 3.1));
    if (since < 20 && Math.random() < 0.5) {
        const at = big.impact.clone().add(new THREE.Vector3((Math.random() - 0.5) * 20, 1, (Math.random() - 0.5) * 20));
        spark(at, new THREE.Vector3((Math.random() - 0.5) * 2, 3 + Math.random() * 6, (Math.random() - 0.5) * 2),
            FIRE[1 + Math.floor(Math.random() * 2)], 2 + Math.random(), 1, { cools: true });
    }

    if (since > AFTERMATH) {
        putAway(one);
        return 0;
    }
    // the flash, then a faint glow while it burns
    return Math.pow(Math.max(0, 1 - since / 1.6), 2) + 0.06 * Math.max(0, 1 - since / 25);
}

function updateBig(now) {
    if (comingSoon.length === 0 && now > nextBig) {
        launchVolley(now);
    }
    comingSoon = comingSoon.filter(when => {
        if (now >= when) {
            launchBig(now);
            return false;
        }
        return true;
    });
    let light = 0;
    bigOnes.forEach(one => {
        if (one.meteor) {
            light += updateOneBig(one, now);
        }
    });
    // the impacts light up the sky and the land
    light = Math.min(light, 1.5);
    skyDome.material.color.setRGB(1 + light * 3, 1 + light * 1.4, 1 + light * 0.6);
    groundMaterial.color.copy(GROUND).lerp(WARM, Math.min(1, light * 0.35));
    grassUniforms.glow.value = Math.min(1, light * 0.8);
    hillMaterial.color.copy(HILLS).lerp(WARM, Math.min(1, light * 0.4));
}

// press M to call one down now
window.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() === 'm' && comingSoon.length === 0) {
        nextBig = 0;
    }
    if (event.key.toLowerCase() === 'f') {
        farmScene = null;
        nextFarmScene = 0;
    }
    if (event.key.toLowerCase() === 'g' && !flock) {
        nextFlock = 0;
    }
    if (event.key.toLowerCase() === 'b' && !swarm) {
        nextSwarm = 0;
    }
});

// ------------------------------------------------------------------ ground

// the ground: a dithered pixel texture of darker and lighter patches, some
// a touch greener, tinted by the material colour so a meteor can light it up
const GROUND = new THREE.Color('#0e1020');
const groundTexture = (() => {
    const size = 64;
    const canvas2d = document.createElement('canvas');
    canvas2d.width = canvas2d.height = size;
    const context = canvas2d.getContext('2d');
    const image = context.createImageData(size, size);
    // a few big soft waves that wrap round, so the tiles join up
    const waves = Array.from({ length: 5 }, () => ({
        x: 1 + Math.floor(Math.random() * 3), y: 1 + Math.floor(Math.random() * 3), phase: Math.random() * 7,
    }));
    const wavy = (x, y, offset) => waves.reduce((sum, w) =>
        sum + Math.sin((x * w.x + y * w.y) / size * Math.PI * 2 + w.phase + offset), 0) / waves.length;
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    const levels = [0.5, 0.66, 0.82, 1];
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const shade = 0.5 + 0.5 * wavy(x, y, 0) + (Math.random() - 0.5) * 0.35;
            const dither = (bayer[(y % 4) * 4 + (x % 4)] + 0.5) / 16 - 0.5;
            const level = levels[THREE.MathUtils.clamp(Math.round(shade * 3 + dither), 0, 3)];
            const green = wavy(x, y, 2) > 0.2;
            const i = (y * size + x) * 4;
            image.data.set([
                255 * level * (green ? 0.8 : 0.95),
                255 * level,
                255 * level * (green ? 0.75 : 1),
                255,
            ], i);
        }
    }
    context.putImageData(image, 0, 0);
    const texture = new THREE.CanvasTexture(canvas2d);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    // a tile every 8 steps
    texture.repeat.set((SKY_RADIUS + 40) / 4, (SKY_RADIUS + 40) / 4);
    // crisp pixels close up, smoothed out far away so it doesn't shimmer
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestMipmapLinearFilter;
    return texture;
})();
const HILLS = new THREE.Color('#0a0b17');
const groundMaterial = new THREE.MeshBasicMaterial({ color: GROUND, map: groundTexture });
const hillMaterial = new THREE.MeshBasicMaterial({ color: HILLS });
{
    const ground = new THREE.Mesh(new THREE.CircleGeometry(SKY_RADIUS + 40, 48), groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);

    for (let i = 0; i < 26; i++) {
        const azimuth = (i / 26) * Math.PI * 2 + Math.random() * 0.2;
        const distance = 140 + Math.random() * 90;
        const height = 8 + Math.random() * 18;
        const hill = new THREE.Mesh(new THREE.ConeGeometry(25 + Math.random() * 30, height, 5), hillMaterial);
        hill.position.copy(direction(0, azimuth).multiplyScalar(distance)).setY(height / 2 - 1);
        scene.add(hill);
    }

    const treeMaterial = new THREE.MeshBasicMaterial({ color: '#030306' });
    for (const [azimuthDegrees, distance] of [[60, 14], [140, 22], [210, 18], [250, 11], [300, 26], [320, 16]]) {
        const tree = new THREE.Group();
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 1.4, 5), treeMaterial);
        trunk.position.y = 0.7;
        tree.add(trunk);
        for (let layer = 0; layer < 3; layer++) {
            const leaves = new THREE.Mesh(new THREE.ConeGeometry(1.6 - layer * 0.4, 2, 6), treeMaterial);
            leaves.position.y = 2 + layer * 1.1;
            tree.add(leaves);
        }
        tree.position.copy(direction(0, THREE.MathUtils.degToRad(azimuthDegrees)).multiplyScalar(distance));
        tree.scale.setScalar(1 + Math.random() * 0.6);
        scene.add(tree);
    }
}

// ------------------------------------------------------------------ grass

// thousands of little blades round where you sit, thick close by and thinning
// out. Moonlit at the tips
const grassUniforms = { glow: { value: 0 } };
{
    const BLADES = 7000;
    const blade = new THREE.BufferGeometry();
    blade.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0], 3));
    const grass = new THREE.InstancedMesh(blade, new THREE.ShaderMaterial({
        uniforms: grassUniforms,
        vertexShader: `
            attribute float shade;
            varying float vHeight;
            varying float vShade;
            void main() {
                vHeight = position.y;
                vShade = shade;
                gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: `
            uniform float glow;
            varying float vHeight;
            varying float vShade;
            void main() {
                vec3 base = vec3(0.035, 0.045, 0.07);
                vec3 tip = vec3(0.09, 0.12, 0.15);
                vec3 color = mix(base, tip, vHeight) * vShade;
                // lit orange when a meteor comes down
                color = mix(color, vec3(0.3, 0.12, 0.05), glow * vHeight);
                gl_FragColor = vec4(color, 1.0);
            }`,
        side: THREE.DoubleSide,
    }), BLADES);
    const shades = new Float32Array(BLADES);
    const placing = new THREE.Object3D();
    for (let i = 0; i < BLADES; i++) {
        const distance = 0.8 + Math.pow(Math.random(), 2) * 30;
        const around = Math.random() * Math.PI * 2;
        placing.position.set(Math.sin(around) * distance, 0, -Math.cos(around) * distance);
        placing.rotation.set((Math.random() - 0.5) * 0.4, Math.random() * Math.PI, (Math.random() - 0.5) * 0.4);
        placing.scale.set(0.06 + Math.random() * 0.06, 0.25 + Math.random() * 0.45, 1);
        placing.updateMatrix();
        grass.setMatrixAt(i, placing.matrix);
        shades[i] = 0.7 + Math.random() * 0.6;
    }
    blade.setAttribute('shade', new THREE.InstancedBufferAttribute(shades, 1));
    grass.frustumCulled = false;
    scene.add(grass);
}

// where the farmhouse stands: off to your right and a little behind, out of view when you
// start, so you have to look round to find it
const FARM_AZIMUTH = THREE.MathUtils.degToRad(110);
const FARM_DISTANCE = 40;

// ------------------------------------------------------------------ tree billboards

// flat pixel-art pines that always turn to face you, like old games did
// forests: cheap, so there can be lots of them further out
function pineTexture() {
    const width = 15;
    const height = 32;
    const art = document.createElement('canvas');
    art.width = width;
    art.height = height;
    const pen = art.getContext('2d');
    pen.fillStyle = '#fff';
    // trunk
    pen.fillRect(6, 27, 3, 5);
    // three tiers of branches, each a stepped triangle
    for (const [top, bottom, halfWidth] of [[1, 12, 4], [8, 20, 6], [15, 28, 7]]) {
        for (let y = top; y < bottom; y++) {
            const half = Math.round(((y - top) / (bottom - top - 1)) * halfWidth);
            pen.fillRect(7 - half, y, half * 2 + 1, 1);
        }
    }
    const texture = new THREE.CanvasTexture(art);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    return texture;
}

{
    const texture = pineTexture();
    const near = new THREE.Color('#020205');
    const far = new THREE.Color('#141634');
    for (let i = 0; i < 70; i++) {
        const azimuth = Math.random() * Math.PI * 2;
        const distance = 28 + Math.pow(Math.random(), 0.7) * 100;
        // leave the farmhouse's bit of field clear
        const offFarm = Math.atan2(Math.sin(azimuth - FARM_AZIMUTH), Math.cos(azimuth - FARM_AZIMUTH));
        if (Math.abs(offFarm) < 0.3 && distance < FARM_DISTANCE + 25) {
            continue;
        }
        const height = 6 + Math.random() * 6;
        // further away, a little bluer, like there's air in the way
        const tint = near.clone().lerp(far, (distance - 28) / 100);
        const tree = card(new THREE.MeshBasicMaterial({ map: texture, color: tint, alphaTest: 0.5 }), { upright: true });
        tree.scale.set(height * 15 / 32, height, 1);
        tree.position.copy(direction(0, azimuth).multiplyScalar(distance)).setY(height / 2);
        scene.add(tree);
    }
}

// ------------------------------------------------------------------ the farmhouse

// a little low-poly farmhouse across the field, lights on. Now and then
// someone shows up in the big window: walks past, stops to look out, has a
// drink, gives you a wave. Sometimes they turn the lights off for a bit
const WINDOW_W = 24;
const WINDOW_H = 28;
const windowCanvas = document.createElement('canvas');
windowCanvas.width = WINDOW_W;
windowCanvas.height = WINDOW_H;
const windowContext = windowCanvas.getContext('2d');
const windowTexture = new THREE.CanvasTexture(windowCanvas);
windowTexture.magFilter = THREE.NearestFilter;
windowTexture.minFilter = THREE.NearestFilter;
windowTexture.generateMipmaps = false;
windowTexture.colorSpace = THREE.SRGBColorSpace;

const farmGlows = [];
let upstairsWindow;
{
    const farm = new THREE.Group();
    const material = color => new THREE.MeshLambertMaterial({ color, flatShading: true });
    const walls = material('#3b3247');
    const roof = material('#2b1d24');
    const wood = material('#2a1c16');
    const W = 8;
    const H = 4.5;
    const D = 6;

    const body = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), walls);
    body.position.y = H / 2;
    farm.add(body);

    // a pitched roof, overhanging a little, and a chimney
    const gable = new THREE.Shape();
    gable.moveTo(-W / 2 - 0.4, 0);
    gable.lineTo(W / 2 + 0.4, 0);
    gable.lineTo(0, 2.7);
    gable.closePath();
    const roofMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(gable, { depth: D + 0.6, bevelEnabled: false }), roof);
    roofMesh.position.set(0, H, -D / 2 - 0.3);
    farm.add(roofMesh);
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.8, 0.7), roof);
    chimney.position.set(2.2, H + 1.9, -0.8);
    farm.add(chimney);

    // the door
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.3, 0.12), wood);
    door.position.set(-2.4, 1.15, D / 2 + 0.03);
    farm.add(door);

    // the big window, drawn into a little canvas so someone can be in it
    const front = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.2 * WINDOW_H / WINDOW_W),
        new THREE.MeshBasicMaterial({ map: windowTexture }));
    front.position.set(1.3, 2.3, D / 2 + 0.02);
    farm.add(front);

    // a small window up in the gable, lit by something flickery
    upstairsWindow = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshBasicMaterial({ color: '#ffb35c' }));
    upstairsWindow.position.set(0, H + 0.9, D / 2 + 0.32);
    farm.add(upstairsWindow);

    farm.position.copy(direction(0, FARM_AZIMUTH).multiplyScalar(FARM_DISTANCE));
    // the front faces you
    farm.lookAt(0, 0, 0);
    scene.add(farm);

    // a soft warm glow round each window, and a patch of light on the grass
    const glowAt = (local, size, opacity) => {
        const glow = glowSprite('#ff9a40');
        glow.position.copy(farm.localToWorld(local.clone()));
        glow.scale.setScalar(size);
        glow.visible = true;
        glow.userData.opacity = opacity;
        farmGlows.push(glow);
        return glow;
    };
    farm.updateMatrixWorld();
    glowAt(new THREE.Vector3(1.3, 2.3, D / 2 + 0.6), 5, 0.16);
    glowAt(new THREE.Vector3(1.3, 0.2, D / 2 + 2.5), 6, 0.1);
    glowAt(new THREE.Vector3(0, H + 0.9, D / 2 + 0.6), 2.5, 0.15);
}

// the person in the window, as a dark pixel shape against the lamplight
function drawWindow(person, lightsOn) {
    const c = windowContext;
    // lamplight, warmer and dimmer towards the bottom, or dark
    const bands = lightsOn ? ['#ffd08a', '#ffc070', '#f4a552', '#e08a3c'] : ['#1a1220', '#160f1b', '#130d18', '#100b14'];
    bands.forEach((color, i) => {
        c.fillStyle = color;
        c.fillRect(0, Math.floor(i * WINDOW_H / 4), WINDOW_W, Math.ceil(WINDOW_H / 4));
    });
    if (person && lightsOn) {
        c.fillStyle = '#2a140c';
        const x = Math.round(person.x);
        const y = person.bob;
        const block = (x0, y0, w, h) => c.fillRect(x0, y0 + y, w, h);
        // head, neck, shoulders and body (from the waist up, the sill hides the rest)
        block(x - 1, 7, 2, 1);
        block(x - 2, 8, 4, 3);
        block(x - 1, 11, 2, 1);
        block(x - 1, 12, 2, 1);
        block(x - 3, 13, 6, 1);
        block(x - 4, 14, 8, WINDOW_H);
        // arms
        if (person.pose === 'wave') {
            const swing = person.frame % 2;
            block(x + 4, 14, 2, WINDOW_H);
            block(x - 6, 6, 2, 9);
            block(x - 7 + swing * 2, 3, 2, 3);
        } else if (person.pose === 'drink') {
            block(x - 6, 14, 2, WINDOW_H);
            if (person.frame % 2) {
                // cup up to the mouth
                block(x + 4, 10, 2, 5);
                block(x + 2, 9, 2, 2);
            } else {
                block(x + 4, 14, 2, WINDOW_H);
                block(x + 5, 18, 2, 2);
            }
        } else {
            block(x - 6, 14, 2, WINDOW_H);
            block(x + 4, 14, 2, WINDOW_H);
        }
    }
    // the window frame: a cross of glazing bars and an edge
    c.fillStyle = '#1a1210';
    c.fillRect(0, 0, WINDOW_W, 1);
    c.fillRect(0, WINDOW_H - 1, WINDOW_W, 1);
    c.fillRect(0, 0, 1, WINDOW_H);
    c.fillRect(WINDOW_W - 1, 0, 1, WINDOW_H);
    c.fillRect(Math.floor(WINDOW_W / 2), 0, 1, WINDOW_H);
    c.fillRect(0, Math.floor(WINDOW_H / 2), WINDOW_W, 1);
    windowTexture.needsUpdate = true;
}

// a boom knocks the farmhouse power about: the lights flicker off and on a
// few times, then come back for good. The candle upstairs doesn't care
let flickers = [];

function powerCut(now) {
    // when the lights go off and on: an odd mix of quick blinks and longer outs
    flickers = [];
    let at = now + 0.05 + Math.random() * 0.2;
    const times = 4 + 2 * Math.floor(Math.random() * 2);
    for (let i = 0; i < times; i++) {
        flickers.push(at);
        at += i % 2 === 0 ? 0.08 + Math.random() * 0.5 : 0.06 + Math.random() * 0.25;
    }
}

function powerOn(now) {
    // off after each odd number of switches, on again after each even one
    return flickers.filter(when => now >= when).length % 2 === 0;
}

// what's happening in the window: a little script, picked at random each time
let farmScene = null;
let nextFarmScene = 6 + Math.random() * 8;
let lastWindowDrawing = '';
const OFF_LEFT = -6;
const OFF_RIGHT = WINDOW_W + 6;
const MIDDLE = WINDOW_W / 2;

function pickFarmScene(now) {
    const kinds = [['walk', 3], ['look', 2], ['drink', 2], ['wave', 1.5], ['lightsOut', 1.2]];
    let roll = Math.random() * kinds.reduce((sum, [, weight]) => sum + weight, 0);
    const kind = kinds.find(([, weight]) => (roll -= weight) < 0)[0];
    const fromLeft = Math.random() < 0.5;
    const lengths = { walk: 5, look: 9, drink: 10, wave: 7, lightsOut: 12 + Math.random() * 10 };
    farmScene = { kind, born: now, length: lengths[kind], from: fromLeft ? OFF_LEFT : OFF_RIGHT, to: fromLeft ? OFF_RIGHT : OFF_LEFT };
}

// someone walks in, does their thing in the middle, and walks out again
function personAt(sceneNow, t) {
    const walkTime = 1.6;
    const bob = Math.floor(t * 4) % 2;
    if (sceneNow.kind === 'walk') {
        const x = sceneNow.from + (sceneNow.to - sceneNow.from) * (t / sceneNow.length);
        return { x, bob, pose: 'stand', frame: 0 };
    }
    if (t < walkTime) {
        return { x: sceneNow.from + (MIDDLE - sceneNow.from) * (t / walkTime), bob, pose: 'stand', frame: 0 };
    }
    if (t > sceneNow.length - walkTime) {
        const out = (t - (sceneNow.length - walkTime)) / walkTime;
        return { x: MIDDLE + (sceneNow.to - MIDDLE) * out, bob, pose: 'stand', frame: 0 };
    }
    const still = t - walkTime;
    if (sceneNow.kind === 'wave') {
        return { x: MIDDLE, bob: 0, pose: 'wave', frame: Math.floor(still * 4) };
    }
    if (sceneNow.kind === 'drink') {
        // a sip every couple of seconds
        return { x: MIDDLE, bob: 0, pose: 'drink', frame: still % 2.4 > 1.4 ? 1 : 0 };
    }
    return { x: MIDDLE, bob: 0, pose: 'stand', frame: 0 };
}

function updateFarm(now) {
    if (!farmScene && now > nextFarmScene) {
        pickFarmScene(now);
    }
    let person = null;
    let lightsOn = true;
    if (farmScene) {
        const t = now - farmScene.born;
        if (t > farmScene.length) {
            farmScene = null;
            // most of the time there's nobody there
            nextFarmScene = now + 12 + Math.random() * 30;
        } else if (farmScene.kind === 'lightsOut') {
            lightsOn = false;
        } else {
            person = personAt(farmScene, t);
        }
    }
    if (!powerOn(now)) {
        lightsOn = false;
    }
    // only redraw when something in the window has changed
    const drawing = person ? `${Math.round(person.x)},${person.bob},${person.pose},${person.frame},${lightsOn}` : `${lightsOn}`;
    if (drawing !== lastWindowDrawing) {
        lastWindowDrawing = drawing;
        drawWindow(person, lightsOn);
    }
    // the glows go with the lights, and the upstairs one flickers like a candle
    const flicker = 0.85 + 0.15 * Math.sin(now * 9) * Math.sin(now * 5.3);
    upstairsWindow.material.color.setRGB(1, 0.7 * flicker, 0.36 * flicker);
    farmGlows.forEach((glow, i) => {
        const on = i === 2 ? flicker : lightsOn ? 1 : 0;
        glow.material.opacity = glow.userData.opacity * on;
    });
}

// ------------------------------------------------------------------ fireflies

const fireflies = [];
const fireflyGeometry = new THREE.BufferGeometry();
{
    const warm = new THREE.Color('#ffe27a');
    const count = 22;
    for (let i = 0; i < count; i++) {
        fireflies.push({
            home: direction(0, Math.random() * Math.PI * 2).multiplyScalar(4 + Math.random() * 12).setY(0.4 + Math.random() * 1.6),
            phase: Math.random() * 100,
        });
    }
    fireflyGeometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
    fireflyGeometry.setAttribute('tint', new THREE.Float32BufferAttribute(fireflies.flatMap(() => warm.toArray()), 3));
    fireflyGeometry.setAttribute('size', new THREE.Float32BufferAttribute(fireflies.map(() => 1), 1));
    fireflyGeometry.setAttribute('phase', new THREE.Float32BufferAttribute(fireflies.map(() => 0), 1));
    scene.add(new THREE.Points(fireflyGeometry, new THREE.ShaderMaterial({
        uniforms: { pointScale },
        vertexShader: `
            attribute float size;
            attribute vec3 tint;
            attribute float phase;
            uniform float pointScale;
            varying vec3 vTint;
            void main() {
                vTint = tint * phase;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                gl_PointSize = floor(size * pointScale + 0.5);
            }`,
        fragmentShader: `
            varying vec3 vTint;
            void main() { gl_FragColor = vec4(vTint, 1.0); }`,
        depthWrite: false,
    })));
}

function updateFireflies(now) {
    const position = fireflyGeometry.attributes.position;
    const glow = fireflyGeometry.attributes.phase;
    fireflies.forEach((fly, i) => {
        const t = now * 0.3 + fly.phase;
        position.setXYZ(i,
            fly.home.x + Math.sin(t * 0.7) * 0.8,
            fly.home.y + Math.sin(t * 1.3) * 0.3,
            fly.home.z + Math.cos(t * 0.5) * 0.8);
        // slow blinks, mostly dark
        glow.setX(i, Math.max(0, Math.sin(t * 1.1)) ** 3);
    });
    position.needsUpdate = true;
    glow.needsUpdate = true;
}

// ------------------------------------------------------------------ birds

// now and then a skein of geese flies across in a V, low down, as dark
// shapes against the glow of the horizon, honking to each other

// wings up, level, down: tiny pixel frames
const BIRD_FRAMES = [
    ['#.......#',
     '.#.....#.',
     '..##.##..',
     '....#....'],
    ['.........',
     '.........',
     '###.#.###',
     '...#.#...'],
    ['.........',
     '....#....',
     '..##.##..',
     '.#.....#.'],
].map(rows => {
    const canvas2d = document.createElement('canvas');
    canvas2d.width = rows[0].length;
    canvas2d.height = rows.length;
    const context = canvas2d.getContext('2d');
    context.fillStyle = '#ffffff';
    rows.forEach((row, y) => [...row].forEach((pixel, x) => {
        if (pixel === '#') {
            context.fillRect(x, y, 1, 1);
        }
    }));
    const texture = new THREE.CanvasTexture(canvas2d);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    return texture;
});
// up, level, down, level
const FLAP = [0, 1, 2, 1];

const birds = Array.from({ length: 14 }, () => {
    const sprite = card(new THREE.MeshBasicMaterial({
        map: BIRD_FRAMES[1], color: '#000000', alphaTest: 0.5, depthWrite: false,
    }));
    sprite.scale.set(6.5, 2.9, 1);
    sprite.visible = false;
    scene.add(sprite);
    return sprite;
});
let flock = null;
let nextFlock = 5 + Math.random() * 5;

function launchFlock(now) {
    const way = Math.random() < 0.5 ? -1 : 1;
    const count = 5 + Math.floor(Math.random() * (birds.length - 4));
    // like real geese, one arm of the V is usually longer than the other
    const lopsided = 0.5 + (Math.random() - 0.5) * 0.5;
    const rows = { [-1]: 0, [1]: 0 };
    flock = {
        born: now,
        way,
        // starts off to one side of where you're looking and crosses in front
        from: -facing(look) - way * (0.9 + Math.random() * 0.2),
        speed: 0.06 + Math.random() * 0.03,
        elevation: THREE.MathUtils.degToRad(8 + Math.random() * 14),
        distance: 90 + Math.random() * 40,
        nextHonk: now + 1,
        travelled: 0,
        overhead: Math.random() < 0.4 ? overheadPath(-facing(look)) : null,
        members: birds.slice(0, count).map((sprite, i) => {
            const side = Math.random() < lopsided ? 1 : -1;
            const row = i === 0 ? 0 : ++rows[side];
            // its place in the V: how far behind the leader, out to the side, and up
            const slot = new THREE.Vector3(row * 3.5, side * row * 2.5, -row * 0.25);
            return {
                sprite,
                slot,
                // where it actually is, drifting round its place
                offset: slot.clone().add(randomDirection().multiplyScalar(1.5)),
                velocity: new THREE.Vector3(),
                flap: 0,
                phase: Math.random() * 10,
                flapRate: 5 + Math.random() * 2,
            };
        }),
    };
}

// sometimes they come right over your head instead, from behind you, and fly
// off into the distance in front of you
function overheadPath(toward) {
    const az = toward + (Math.random() - 0.5) * 0.6;
    const heading = direction(0, az);
    const side = direction(0, az + Math.PI / 2);
    const start = heading.clone().multiplyScalar(-260)
        .addScaledVector(side, (Math.random() - 0.5) * 50)
        .setY(45 + Math.random() * 25);
    return { start, heading, side, length: 520 };
}

const flockCentre = new THREE.Vector3();
const flockHeading = new THREE.Vector3();
const flockSide = new THREE.Vector3();

function updateBirds(now, dt) {
    if (!flock) {
        if (now > nextFlock) {
            launchFlock(now);
        }
        return;
    }
    flock.travelled += dt * flock.speed * (1 + 2.5 * panic);
    const travelled = flock.travelled;
    if (travelled > 2.2) {
        flock.members.forEach(member => { member.sprite.visible = false; });
        flock = null;
        nextFlock = now + 15 + Math.random() * 20;
        return;
    }
    // round in a big arc at the same distance, so they never get closer or further
    if (flock.overhead) {
        const path = flock.overhead;
        flockCentre.copy(path.start).addScaledVector(path.heading, path.length * travelled / 2.2);
        flockHeading.copy(path.heading);
        flockSide.copy(path.side);
    } else {
        const around = flock.from + flock.way * travelled;
        flockCentre.copy(direction(flock.elevation, around)).multiplyScalar(flock.distance);
        flockHeading.copy(direction(0, around + flock.way * Math.PI / 2));
        flockSide.copy(direction(0, around)); // out away from you
    }
    // a little bit of boids: each goose is pulled back to its place in the V,
    // wanders a bit, and keeps clear of its neighbours, so the V shuffles about
    flock.members.forEach(member => {
        const pull = member.slot.clone().sub(member.offset).multiplyScalar(0.6);
        const wander = randomDirection().multiplyScalar(2.5 + 8 * panic);
        const apart = new THREE.Vector3();
        flock.members.forEach(other => {
            const gap = member.offset.clone().sub(other.offset);
            const d = gap.length();
            if (other !== member && d < 2.5 && d > 0.01) {
                apart.addScaledVector(gap, 2 / (d * d));
            }
        });
        member.velocity.addScaledVector(pull.add(wander).add(apart), dt);
        member.velocity.multiplyScalar(Math.max(0, 1 - 1.2 * dt));
        member.offset.addScaledVector(member.velocity, dt);
    });
    flock.members.forEach(member => {
        const bob = Math.sin(now * 1.3 + member.phase) * 0.4;
        member.sprite.position.copy(flockCentre)
            .addScaledVector(flockHeading, -member.offset.x)
            .addScaledVector(flockSide, member.offset.y)
            .setY(flockCentre.y + member.offset.z + bob);
        // flap, with the odd glide
        member.flap += dt * member.flapRate * (1 + 1.5 * panic);
        const gliding = panic < 0.2 && Math.sin(now * 0.6 + member.phase) > 0.55;
        const frame = gliding ? 1 : FLAP[Math.floor(member.flap + member.phase) % FLAP.length];
        member.sprite.material.map = BIRD_FRAMES[frame];
        member.sprite.visible = true;
    });
    // a honk now and then, from whichever side of you they are
    if (now > flock.nextHonk) {
        // and honk a lot more when spooked
        flock.nextHonk = now + (0.3 + Math.random() * 2.2) * (1 - 0.8 * panic);
        const seen = flockCentre.clone().project(camera);
        const pan = seen.z < 1 ? THREE.MathUtils.clamp(seen.x, -1, 1) * 0.8 : 0;
        // quieter when they're far off to the side or behind you
        const near = seen.z < 1 && Math.abs(seen.x) < 1.2 ? 1 : 0.4;
        gooseHonk(pan, near);
    }
}

// ------------------------------------------------------------------ a murmuration

// every so often a cloud of little birds swoops in, swirls about as a flock
// for a bit (boids: each one keeps near the others, flies the same way as its
// neighbours and doesn't bump into them), then heads off again

const SMALL_BIRD_FRAMES = [
    ['#.#',
     '.#.'],
    ['...',
     '###'],
].map(rows => {
    const canvas2d = document.createElement('canvas');
    canvas2d.width = rows[0].length;
    canvas2d.height = rows.length;
    const context = canvas2d.getContext('2d');
    context.fillStyle = '#ffffff';
    rows.forEach((row, y) => [...row].forEach((pixel, x) => {
        if (pixel === '#') {
            context.fillRect(x, y, 1, 1);
        }
    }));
    const texture = new THREE.CanvasTexture(canvas2d);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    return texture;
});

const SWARM_SIZE = 45;
const ARRIVE = 7;   // seconds flying in
const SWIRL = 16;   // seconds swirling about
const LEAVE = 12;   // seconds heading off
const swarmBirds = Array.from({ length: SWARM_SIZE }, () => {
    const sprite = card(new THREE.MeshBasicMaterial({
        map: SMALL_BIRD_FRAMES[0], color: '#000000', alphaTest: 0.5, depthWrite: false,
    }));
    sprite.scale.set(2.6, 1.7, 1);
    sprite.visible = false;
    scene.add(sprite);
    return { sprite, position: new THREE.Vector3(), velocity: new THREE.Vector3(), phase: 0, flap: 0 };
});
let swarm = null;
let nextSwarm = 20 + Math.random() * 10;

function launchSwarm(now, startledAt = null) {
    const way = Math.random() < 0.5 ? -1 : 1;
    const home = startledAt ? azimuthOf(startledAt) : -facing(look) + (Math.random() - 0.5) * 0.8;
    swarm = {
        born: now,
        way,
        home,
        homeElevation: THREE.MathUtils.degToRad(12 + Math.random() * 10),
        distance: 80 + Math.random() * 30,
        target: new THREE.Vector3(),
    };
    // they come in from off to one side
    const from = direction(swarm.homeElevation, home - way * 1.0).multiplyScalar(swarm.distance);
    swarmBirds.forEach(bird => {
        bird.position.copy(from).add(randomDirection().multiplyScalar(8));
        bird.velocity.copy(randomDirection()).multiplyScalar(5);
        bird.phase = Math.random() * 10;
        bird.flap = 0;
        bird.sprite.visible = true;
    });
    if (startledAt) {
        // straight up out of the trees in front of the blast, and off they go
        swarm.born = now - ARRIVE - SWIRL;
        const trees = direction(0, home).multiplyScalar(swarm.distance);
        swarmBirds.forEach(bird => {
            bird.position.copy(trees).add(randomDirection().multiplyScalar(6)).setY(14 + Math.random() * 5);
            bird.velocity.copy(randomDirection()).multiplyScalar(10).setY(15 + Math.random() * 10);
        });
    }
}

// where the flock is heading for: in from the side, a wander round its spot, then away
function swarmTarget(age) {
    let around = swarm.home;
    let elevation = swarm.homeElevation;
    if (age < ARRIVE) {
        around -= swarm.way * 1.0 * (1 - age / ARRIVE);
    } else if (age < ARRIVE + SWIRL) {
        const t = age - ARRIVE;
        around += Math.sin(t * 0.7) * 0.18;
        elevation += Math.sin(t * 1.1) * 0.06;
    } else {
        const t = (age - ARRIVE - SWIRL) / LEAVE;
        around += swarm.way * 2 * t;
        elevation += 0.15 * t;
    }
    return swarm.target.copy(direction(elevation, around)).multiplyScalar(swarm.distance);
}

const steer = new THREE.Vector3();
const centre = new THREE.Vector3();
const heading = new THREE.Vector3();
const apart = new THREE.Vector3();
const gap = new THREE.Vector3();

function updateSwarm(now, dt) {
    if (!swarm) {
        if (now > nextSwarm) {
            launchSwarm(now);
        }
        return;
    }
    const age = now - swarm.born;
    if (age > ARRIVE + SWIRL + LEAVE) {
        swarmBirds.forEach(bird => { bird.sprite.visible = false; });
        swarm = null;
        nextSwarm = now + 30 + Math.random() * 30;
        return;
    }
    const target = swarmTarget(age);
    swarmBirds.forEach(bird => {
        centre.set(0, 0, 0);
        heading.set(0, 0, 0);
        apart.set(0, 0, 0);
        let neighbours = 0;
        swarmBirds.forEach(other => {
            if (other === bird) {
                return;
            }
            gap.subVectors(bird.position, other.position);
            const d = gap.length();
            if (d < 9) {
                centre.add(other.position);
                heading.add(other.velocity);
                neighbours++;
                if (d < 2 && d > 0.01) {
                    apart.addScaledVector(gap, 1 / (d * d));
                }
            }
        });
        steer.set(0, 0, 0);
        if (neighbours) {
            // stick together, fly the same way
            steer.addScaledVector(centre.divideScalar(neighbours).sub(bird.position), 0.8);
            steer.addScaledVector(heading.divideScalar(neighbours).sub(bird.velocity), 0.9);
        }
        // don't bump into each other
        steer.addScaledVector(apart, 25);
        // and all head for the same spot
        steer.addScaledVector(gap.subVectors(target, bird.position).normalize().multiplyScalar(22).sub(bird.velocity), 0.7);
        // spooked: away from the blast, fast
        if (panic > 0 && lastImpact) {
            gap.subVectors(bird.position, lastImpact).setY(0).normalize();
            steer.addScaledVector(gap, 40 * panic);
            steer.y += 15 * panic;
        }
        // keep above the hills
        if (bird.position.y < 18) {
            steer.y += (18 - bird.position.y) * 2;
        }
        bird.velocity.addScaledVector(steer, dt);
        const speed = bird.velocity.length();
        const hurry = 1 + 1.5 * panic;
        bird.velocity.multiplyScalar(THREE.MathUtils.clamp(speed, 12 * hurry, 28 * hurry) / Math.max(speed, 0.001));
    });
    swarmBirds.forEach(bird => {
        bird.position.addScaledVector(bird.velocity, dt);
        bird.sprite.position.copy(bird.position);
        bird.flap += dt * 9 * (1 + panic);
        bird.sprite.material.map = SMALL_BIRD_FRAMES[Math.floor(bird.flap + bird.phase) % 2];
    });
}

// ------------------------------------------------------------------ far-off birds

// little groups of birds way off, drifting along just above the hills.
// There's nearly always one or two about somewhere round the horizon
const FAR_GROUPS = 4;
const FAR_PER_GROUP = 8;
const farGroups = Array.from({ length: FAR_GROUPS }, () => ({
    birds: Array.from({ length: FAR_PER_GROUP }, () => {
        const sprite = card(new THREE.MeshBasicMaterial({
            map: SMALL_BIRD_FRAMES[0], color: '#000000', alphaTest: 0.5, depthWrite: false,
        }));
        sprite.visible = false;
        scene.add(sprite);
        return { sprite, along: 0, out: 0, up: 0, phase: 0 };
    }),
    flight: null,
}));
let nextFarGroup = 1;

function launchFarGroup(now) {
    const group = farGroups.find(g => !g.flight);
    if (!group) {
        return;
    }
    // half the time somewhere you're looking, otherwise anywhere round
    const around = Math.random() < 0.5 ? -facing(look) + (Math.random() - 0.5) * 1.4 : Math.random() * Math.PI * 2;
    const count = 3 + Math.floor(Math.random() * (FAR_PER_GROUP - 2));
    group.flight = {
        born: now,
        around,
        way: Math.random() < 0.5 ? -1 : 1,
        speed: 0.02 + Math.random() * 0.02,
        travelled: 0,
        lasts: 25 + Math.random() * 15,
        elevation: THREE.MathUtils.degToRad(7 + Math.random() * 6),
        distance: 200 + Math.random() * 60,
        count,
    };
    group.birds.forEach((bird, i) => {
        bird.along = (Math.random() - 0.5) * 16;
        bird.out = (Math.random() - 0.5) * 10;
        bird.up = (Math.random() - 0.5) * 5;
        bird.phase = Math.random() * 10;
        bird.sprite.visible = i < count;
    });
}

function updateFarBirds(now, dt) {
    if (now > nextFarGroup) {
        launchFarGroup(now);
        nextFarGroup = now + 5 + Math.random() * 10;
    }
    farGroups.forEach(group => {
        const flight = group.flight;
        if (!flight) {
            return;
        }
        const age = now - flight.born;
        if (age > flight.lasts) {
            group.birds.forEach(bird => { bird.sprite.visible = false; });
            group.flight = null;
            return;
        }
        flight.travelled += dt * flight.speed * (1 + 2 * panic);
        const around = flight.around + flight.way * flight.travelled;
        const centre = direction(flight.elevation, around).multiplyScalar(flight.distance);
        const heading = direction(0, around + flight.way * Math.PI / 2);
        const outward = direction(0, around);
        // they shrink away to nothing at the start and end, as if from far off
        const size = Math.min(1, age / 2, (flight.lasts - age) / 2);
        group.birds.forEach((bird, i) => {
            if (i >= flight.count) {
                return;
            }
            bird.sprite.position.copy(centre)
                .addScaledVector(heading, bird.along)
                .addScaledVector(outward, bird.out)
                .setY(centre.y + bird.up + Math.sin(now * 1.1 + bird.phase) * 0.8);
            bird.sprite.scale.set(5 * size, 3.3 * size, 1);
            bird.sprite.material.map = SMALL_BIRD_FRAMES[Math.floor(now * 7 * (1 + panic) + bird.phase) % 2];
        });
    });
}

// ------------------------------------------------------------------ you

// look down and there you are: a low-poly scarecrow on a post in the field,
// arms out along the crossbar, straw poking out everywhere
{
    // only the scarecrow is lit; everything else in the scene paints its own colour
    scene.add(new THREE.HemisphereLight('#7c88c0', '#0c0c16', 0.9));
    const moonlight = new THREE.DirectionalLight('#c8d0ff', 0.7);
    moonlight.position.copy(direction(THREE.MathUtils.degToRad(24), THREE.MathUtils.degToRad(165)));
    scene.add(moonlight);

    const material = color => new THREE.MeshLambertMaterial({ color, flatShading: true });
    const wood = material('#4a3524');
    const shirt = material('#6a2c2a');
    const patch = material('#3c5a3a');
    const trousers = material('#2c3550');
    const rope = material('#7a6440');
    const straw = material('#c9a54a');

    const scarecrow = new THREE.Group();
    function part(geometry, mat, x, y, z, { rotate = [0, 0, 0], scaleZ = 1 } = {}) {
        const mesh = new THREE.Mesh(geometry, mat);
        mesh.position.set(x, y, z);
        mesh.rotation.set(...rotate);
        mesh.scale.z = scaleZ;
        scarecrow.add(mesh);
        return mesh;
    }
    // a tuft of straw: a few thin cones fanning out along a direction
    function tuft(x, y, z, pointing, count = 4) {
        for (let i = 0; i < count; i++) {
            const cone = part(new THREE.ConeGeometry(0.04, 0.22 + Math.random() * 0.1, 4), straw, x, y, z);
            cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0),
                pointing.clone().add(randomDirection().multiplyScalar(0.45)).normalize());
        }
    }

    // forward is -z; your head sits right on top of the post
    const back = 0;
    const shoulder = 2.35;
    // the post and the crossbar
    part(new THREE.CylinderGeometry(0.07, 0.08, 2.75, 5), wood, 0, 1.375, back);
    part(new THREE.CylinderGeometry(0.055, 0.055, 2.0, 5), wood, 0, shoulder, back, { rotate: [0, 0, Math.PI / 2] });
    // the shirt, stuffed, with a patch on the front
    part(new THREE.CylinderGeometry(0.2, 0.32, 0.85, 6), shirt, 0, 2.0, back, { scaleZ: 0.6 });
    part(new THREE.BoxGeometry(0.16, 0.16, 0.04), patch, 0.08, 1.95, back - 0.19, { rotate: [0.2, 0, 0.3] });
    part(new THREE.CylinderGeometry(0.33, 0.33, 0.07, 6), rope, 0, 1.6, back, { scaleZ: 0.6 });
    tuft(0, 1.52, back, new THREE.Vector3(0, -1, 0), 7);
    tuft(0, 2.45, back - 0.05, new THREE.Vector3(0, 1, -0.3), 4);
    for (const side of [-1, 1]) {
        // a sleeve along the crossbar, straw out of the cuff
        part(new THREE.CylinderGeometry(0.11, 0.15, 0.8, 5), shirt, side * 0.6, shoulder, back, { rotate: [0, 0, -side * Math.PI / 2] });
        tuft(side * 1.0, shoulder, back, new THREE.Vector3(side, -0.2, 0), 5);
        // a trouser leg dangling off the post, straw out of the bottom
        part(new THREE.CylinderGeometry(0.12, 0.1, 0.8, 5), trousers, side * 0.14, 1.15, back - 0.02, { rotate: [0.1, 0, side * 0.06] });
        tuft(side * 0.16, 0.72, back - 0.06, new THREE.Vector3(0, -1, -0.2), 4);
    }
    scene.add(scarecrow);
}

// ------------------------------------------------------------------ zoom

// the zoom narrows the field of view, like a cheap telescope. Spread
// exponentially so each bit of the track feels like the same amount of zoom,
// and the view eases towards it
const WIDE = 70;
const NARROW = 8;
const BUTTON_STEP = 0.1;
// you start at 0; two notches further out go extra wide, 1 is all the way in
const MOST_OUT = -0.2;
let zoom = 0;
let zoomShown = 0;

const zoomTrack = document.getElementById('zoomTrack');
const zoomThumb = document.getElementById('zoomThumb');

function setZoom(amount) {
    // snap away rounding dust, so the buttons always land on the notches
    zoom = THREE.MathUtils.clamp(Math.round(amount * 1000) / 1000, MOST_OUT, 1);
    // zoomed in is at the top, and the thumb stays inside the track
    const along = (zoom - MOST_OUT) / (1 - MOST_OUT);
    zoomThumb.style.bottom = `calc((100% - ${zoomThumb.offsetHeight}px) * ${along})`;
    zoomTrack.setAttribute('aria-valuenow', Math.round(zoom * 100));
}

function updateZoom(dt) {
    zoomShown += (zoom - zoomShown) * Math.min(1, dt * 6);
    camera.fov = WIDE * Math.pow(NARROW / WIDE, zoomShown);
    camera.updateProjectionMatrix();
    pointScale.value = Math.tan(THREE.MathUtils.degToRad(WIDE / 2)) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
}

// drag along the track
function zoomFromPointer(event) {
    const box = zoomTrack.getBoundingClientRect();
    const half = zoomThumb.offsetHeight / 2;
    const along = 1 - (event.clientY - box.top - half) / (box.height - 2 * half);
    setZoom(MOST_OUT + along * (1 - MOST_OUT));
}
zoomTrack.addEventListener('pointerdown', (event) => {
    zoomTrack.setPointerCapture(event.pointerId);
    zoomFromPointer(event);
});
zoomTrack.addEventListener('pointermove', (event) => {
    if (zoomTrack.hasPointerCapture(event.pointerId)) {
        zoomFromPointer(event);
    }
});
zoomTrack.addEventListener('keydown', (event) => {
    const keys = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 };
    if (event.key in keys) {
        event.preventDefault();
        setZoom(zoom + keys[event.key] * BUTTON_STEP);
    }
});
for (const button of document.querySelectorAll('.zoomButton')) {
    button.addEventListener('click', () => setZoom(zoom + Number(button.dataset.step) * BUTTON_STEP));
}
// the mouse wheel zooms too
wrap.addEventListener('wheel', (event) => {
    event.preventDefault();
    setZoom(zoom - event.deltaY * 0.001);
}, { passive: false });
setZoom(0);

// the panels sit on top of the sky, so using them mustn't also drag the view
for (const panel of document.querySelectorAll('.overlay')) {
    panel.addEventListener('pointerdown', (event) => event.stopPropagation());
}

// ------------------------------------------------------------------ fullscreen

// fullscreen: the sky pops out to fill the screen and follows however the
// phone is held. Real fullscreen (and on Android a landscape lock) where the
// browser allows it; otherwise it just fills the page (iPhone)
const fullscreenButton = document.getElementById('fullscreenButton');
async function enterFullscreen() {
    wrap.classList.add('fullscreen');
    document.body.classList.add('noScroll');
    setIcon(fullscreenButton, 'exitFullscreen', 'exit fullscreen');
    try {
        await document.documentElement.requestFullscreen();
        await screen.orientation.lock('landscape');
    } catch (error) {
        // not allowed here, the fake fullscreen above does the job
    }
}

function exitFullscreen() {
    wrap.classList.remove('fullscreen');
    document.body.classList.remove('noScroll');
    setIcon(fullscreenButton, 'fullscreen', 'fullscreen');
    if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
    }
}

fullscreenButton.addEventListener('click', () => {
    if (wrap.classList.contains('fullscreen')) {
        exitFullscreen();
    } else {
        enterFullscreen();
    }
});
// leaving real fullscreen with the back button leaves ours too
document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && wrap.classList.contains('fullscreen')) {
        exitFullscreen();
    }
});


// ------------------------------------------------------------------ sound

const soundButton = document.getElementById('soundButton');

// sound is on by default
let soundWanted = true;

function showSound() {
    setIcon(soundButton, soundWanted ? 'soundOn' : 'soundOff', soundWanted ? 'sound off' : 'sound on');
    soundButton.classList.toggle('active', soundWanted);
}
showSound();

soundButton.addEventListener('click', () => {
    soundWanted = !soundWanted;
    setSound(soundWanted);
    showSound();
});

// browsers hold sound back until the first tap, click or key press, so start
// it then: the first drag, or on a phone the tap that turns the gyro on.
// Several kinds of event, since phones differ in which ones count
function startSoundOnInteraction(event) {
    if (soundButton.contains(event.target)) {
        return; // the sound button handles its own clicks
    }
    if (soundWanted && !soundRunning()) {
        setSound(true);
    }
}
for (const type of ['pointerdown', 'touchend', 'click', 'keydown']) {
    document.addEventListener(type, startSoundOnInteraction, true);
}
setIcon(document.getElementById('resetButton'), 'reset', 'reset view');
setIcon(fullscreenButton, 'fullscreen', 'fullscreen');

// ------------------------------------------------------------------ looking around

// where you're looking, as a rotation. No limits: you can tip right over
// the top and carry on round, upside down. You start facing forward, level
// with the horizon
const look = new THREE.Quaternion();
const worldUp = new THREE.Vector3(0, 1, 0);
const xAxis = new THREE.Vector3(1, 0, 0);
const turn = new THREE.Quaternion();
let lastInput = 0;

// which way round you're facing, ignoring up and down
function facing(q) {
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    // looking straight up or down, go by the top of the view instead
    const flat = Math.hypot(forward.x, forward.z) > 0.01 ? forward : new THREE.Vector3(0, -Math.sign(forward.y), 0).applyQuaternion(q);
    return Math.atan2(-flat.x, -flat.z);
}

// drag with one finger to look, pinch with two to zoom
const fingers = new Map();
let dragging = null;
let pinchGap = null;

function gapBetweenFingers() {
    const [a, b] = [...fingers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
}

// after a pinch, carry on dragging with whichever finger is left
function fingersChanged() {
    pinchGap = fingers.size === 2 ? gapBetweenFingers() : null;
    const left = fingers.size === 1 ? [...fingers.values()][0] : null;
    dragging = left ? { x: left.x, y: left.y } : null;
}

wrap.addEventListener('pointerdown', (event) => {
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    wrap.setPointerCapture(event.pointerId);
    fingersChanged();
});
wrap.addEventListener('pointermove', (event) => {
    if (!fingers.has(event.pointerId)) {
        return;
    }
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinchGap !== null) {
        // spreading your fingers twice as wide makes the sky twice as big,
        // and the zoom slider moves along with it
        const gap = gapBetweenFingers();
        if (gap > 0 && pinchGap > 0) {
            setZoom(zoom + Math.log(gap / pinchGap) / Math.log(WIDE / NARROW));
        }
        pinchGap = gap;
        lastInput = performance.now() / 1000;
        return;
    }
    if (!dragging) {
        return;
    }
    const dx = event.clientX - dragging.x;
    const dy = event.clientY - dragging.y;
    dragging = { x: event.clientX, y: event.clientY };
    // zoomed in, the same drag moves you less
    const speed = 0.005 * camera.fov / WIDE;
    // upside down, left and right swap, so the sky still follows your finger
    const upsideDown = new THREE.Vector3(0, 1, 0).applyQuaternion(look).y < 0;
    look.premultiply(turn.setFromAxisAngle(worldUp, (upsideDown ? -dx : dx) * speed));
    look.multiply(turn.setFromAxisAngle(xAxis, dy * speed));
    lastInput = performance.now() / 1000;
});
function liftFinger(event) {
    fingers.delete(event.pointerId);
    fingersChanged();
}
wrap.addEventListener('pointerup', liftFinger);
// holding a finger down shouldn't select the page or pop up a menu
wrap.addEventListener('contextmenu', (event) => event.preventDefault());
wrap.addEventListener('selectstart', (event) => event.preventDefault());
wrap.addEventListener('pointercancel', liftFinger);

// the gyro: while you hold the gyro button, turning and tilting the phone
// turns and tilts the view by the same amount. Let go and it stays put, then
// grab again to carry on, like picking up a mouse
const gyro = { allowed: false, held: false, have: false, device: new THREE.Quaternion(), grabbedAt: null };
const screenToCamera = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const deviceEuler = new THREE.Euler();
const zAxis = new THREE.Vector3(0, 0, 1);
const touchScreen = window.matchMedia('(pointer: coarse)').matches;

function onOrientation(event) {
    if (event.alpha === null) {
        return;
    }
    const screenAngle = THREE.MathUtils.degToRad((screen.orientation && screen.orientation.angle) || window.orientation || 0);
    deviceEuler.set(
        THREE.MathUtils.degToRad(event.beta),
        THREE.MathUtils.degToRad(event.alpha),
        -THREE.MathUtils.degToRad(event.gamma),
        'YXZ'
    );
    gyro.device.setFromEuler(deviceEuler)
        .multiply(screenToCamera)
        .multiply(new THREE.Quaternion().setFromAxisAngle(zAxis, -screenAngle));
    gyro.have = true;
    if (!gyro.held) {
        return;
    }
    if (gyro.grabbedAt === null) {
        // where the phone and the view were when you grabbed: only changes from here count
        gyro.grabbedAt = {
            device: gyro.device.clone(),
            look: look.clone(),
            // the view may face a different way round than the phone does
            offset: new THREE.Quaternion().setFromAxisAngle(worldUp, facing(look) - facing(gyro.device)),
        };
        return;
    }
    const from = gyro.grabbedAt;
    // how the phone has turned since the grab, swung round to match the view,
    // then applied to the view. Any direction, all the way round
    const moved = gyro.device.clone().multiply(from.device.clone().invert());
    moved.premultiply(from.offset).multiply(from.offset.clone().invert());
    look.copy(moved.multiply(from.look));
}

async function allowGyro() {
    try {
        // iPhones ask first, and only from a tap
        if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
            if (await DeviceOrientationEvent.requestPermission() !== 'granted') {
                throw new Error('permission denied');
            }
        }
    } catch (error) {
        hint.textContent = "the gyro's not allowed, so drag to look around instead";
        return;
    }
    window.addEventListener('deviceorientation', onOrientation);
    gyro.allowed = true;
    gyroButton.classList.remove('dim');
    setIcon(gyroButton, 'gyro', 'hold and move your phone to look around');
    hint.textContent = 'hold the gyro button (bottom left) to look around. You can also drag around. We recommend going fullscreen';
    setTimeout(() => {
        if (!gyro.have) {
            gyroButton.hidden = true;
            hint.textContent = 'this phone has no gyro, so drag to look around instead';
        }
    }, 2000);
}

function grabGyro(event) {
    if (!gyro.allowed) {
        return;
    }
    gyroButton.setPointerCapture(event.pointerId);
    gyro.held = true;
    gyro.grabbedAt = null;
    gyroButton.classList.add('active');
}

function releaseGyro() {
    if (!gyro.held) {
        return;
    }
    gyro.held = false;
    gyro.grabbedAt = null;
    lastInput = performance.now() / 1000;
    gyroButton.classList.remove('active');
}

if (touchScreen && 'DeviceOrientationEvent' in window) {
    gyroButton.hidden = false;
    // the first tap asks for the gyro (iPhones need that), then you hold it to use it
    // dim until it's allowed
    gyroButton.classList.add('dim');
    setIcon(gyroButton, 'gyro', 'turn on the gyro');
    gyroButton.addEventListener('click', () => {
        if (!gyro.allowed) {
            allowGyro();
        }
    });
    gyroButton.addEventListener('pointerdown', grabGyro);
    gyroButton.addEventListener('pointerup', releaseGyro);
    gyroButton.addEventListener('pointercancel', releaseGyro);
    gyroButton.addEventListener('contextmenu', (event) => event.preventDefault());
    hint.textContent = 'hold the gyro button (bottom left) to look around. You can also drag around. We recommend going fullscreen';
} else {
    hint.textContent = 'drag to look around';
}

// back to facing forward, level with the horizon, zoomed out
const resetButton = document.getElementById('resetButton');
resetButton.addEventListener('click', () => {
    look.identity();
    setZoom(0);
    // if you're holding the gyro, carry on from the reset view
    gyro.grabbedAt = null;
    lastInput = performance.now() / 1000;
});

function updateCamera(now, dt) {
    // left alone on a computer, you slowly drift round the sky. On a phone it stays put
    if (!touchScreen && !gyro.held && now - lastInput > 4) {
        look.premultiply(turn.setFromAxisAngle(worldUp, dt * 0.006));
    }
    camera.quaternion.copy(look);
    if (shake > 0) {
        camera.rotateX((Math.random() - 0.5) * 0.012 * shake);
        camera.rotateY((Math.random() - 0.5) * 0.012 * shake);
        shake = Math.max(0, shake - dt * 1.3);
    }
}

// ------------------------------------------------------------------ loop

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    const now = clock.elapsedTime;
    pointMaterial.uniforms.time.value = now;
    starSphere.quaternion.setFromAxisAngle(poleAxis, -now * (Math.PI * 2) / 3600);
    updateShootingStars(now);
    updateBig(now);
    updateBirds(now, dt);
    updateSwarm(now, dt);
    updateFarBirds(now, dt);
    updateFarm(now);
    panic = Math.max(0, panic - dt / 7);
    updateSparks(dt);
    updateFireflies(now);
    updateZoom(dt);
    updateCamera(now, dt);
    faceCards();
    renderer.render(scene, camera);
});
