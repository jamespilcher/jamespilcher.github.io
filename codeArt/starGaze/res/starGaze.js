import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
import { shootingStar as shootingStarSound, setSound, soundRunning } from './ambience.js';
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
    scene.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
        vertexColors: true, side: THREE.BackSide, depthWrite: false,
    })));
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
    const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, color: '#e8ecff', depthWrite: false }));
    moon.position.copy(direction(THREE.MathUtils.degToRad(24), THREE.MathUtils.degToRad(165))).multiplyScalar(SKY_RADIUS - 20);
    moon.scale.setScalar(34);
    scene.add(moon);
}

// ------------------------------------------------------------------ shooting stars

const shootingStar = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
    new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false })
);
scene.add(shootingStar);
let shooting = null;
let nextShootingStar = 4;

function launchShootingStar(now) {
    const start = direction(THREE.MathUtils.degToRad(30 + Math.random() * 45), Math.random() * Math.PI * 2);
    const sideways = new THREE.Vector3().crossVectors(start, randomDirection()).normalize();
    shooting = { born: now, start: start.multiplyScalar(SKY_RADIUS - 10), heading: sideways.multiplyScalar(120) };
    shootingStarSound();
}

function updateShootingStar(now) {
    if (!shooting) {
        if (now > nextShootingStar) {
            launchShootingStar(now);
        }
        return;
    }
    const age = (now - shooting.born) / 0.9;
    if (age > 1) {
        shooting = null;
        shootingStar.material.opacity = 0;
        nextShootingStar = now + 5 + Math.random() * 12;
        return;
    }
    const head = shooting.start.clone().addScaledVector(shooting.heading, age);
    const tail = shooting.start.clone().addScaledVector(shooting.heading, Math.max(0, age - 0.25));
    shootingStar.geometry.setFromPoints([tail, head]);
    shootingStar.material.opacity = Math.sin(age * Math.PI);
}

// ------------------------------------------------------------------ ground

{
    const ground = new THREE.Mesh(
        new THREE.CircleGeometry(SKY_RADIUS + 40, 48),
        new THREE.MeshBasicMaterial({ color: '#090a14' })
    );
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);

    const hillMaterial = new THREE.MeshBasicMaterial({ color: '#0a0b17' });
    for (let i = 0; i < 26; i++) {
        const azimuth = (i / 26) * Math.PI * 2 + Math.random() * 0.2;
        const distance = 140 + Math.random() * 90;
        const height = 8 + Math.random() * 18;
        const hill = new THREE.Mesh(new THREE.ConeGeometry(25 + Math.random() * 30, height, 5), hillMaterial);
        hill.position.copy(direction(0, azimuth).multiplyScalar(distance)).setY(height / 2 - 1);
        scene.add(hill);
    }

    const treeMaterial = new THREE.MeshBasicMaterial({ color: '#030306' });
    for (const [azimuthDegrees, distance] of [[70, 14], [95, 22], [210, 18], [250, 11], [300, 26], [320, 16]]) {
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
        const height = 6 + Math.random() * 6;
        // further away, a little bluer, like there's air in the way
        const tint = near.clone().lerp(far, (distance - 28) / 100);
        const tree = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, color: tint, alphaTest: 0.5 }));
        tree.scale.set(height * 15 / 32, height, 1);
        tree.position.copy(direction(0, azimuth).multiplyScalar(distance)).setY(height / 2);
        scene.add(tree);
    }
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

// ------------------------------------------------------------------ zoom

// the zoom narrows the field of view, like a cheap telescope. Spread
// exponentially so each bit of the track feels like the same amount of zoom,
// and the view eases towards it
const WIDE = 70;
const NARROW = 8;
const BUTTON_STEP = 0.1;
let zoom = 0; // 0 is all the way out, 1 all the way in
let zoomShown = 0;

const zoomTrack = document.getElementById('zoomTrack');
const zoomThumb = document.getElementById('zoomThumb');

function setZoom(amount) {
    zoom = THREE.MathUtils.clamp(amount, 0, 1);
    // zoomed in is at the top, and the thumb stays inside the track
    zoomThumb.style.bottom = `calc((100% - ${zoomThumb.offsetHeight}px) * ${zoom})`;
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
    setZoom(1 - (event.clientY - box.top - half) / (box.height - 2 * half));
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
}

// ------------------------------------------------------------------ loop

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    const now = clock.elapsedTime;
    pointMaterial.uniforms.time.value = now;
    starSphere.quaternion.setFromAxisAngle(poleAxis, -now * (Math.PI * 2) / 3600);
    updateShootingStar(now);
    updateFireflies(now);
    updateZoom(dt);
    updateCamera(now, dt);
    renderer.render(scene, camera);
});
