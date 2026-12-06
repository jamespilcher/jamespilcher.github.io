// Low-poly night sounds, all synthesized: a soft pad, crunchy 8-bit twinkles,
// crickets and a bit of wind. Nothing to download.

let ctx = null;
let master = null;
let crushed = null; // goes through the bitcrusher and echo
let on = false;

const PAD_CHORDS = [
    [110.00, 164.81, 261.63], // A minor
    [87.31, 130.81, 220.00],  // F
    [130.81, 196.00, 329.63], // C
    [98.00, 146.83, 246.94],  // G
];
// A minor pentatonic, up high, for the twinkles
const TWINKLE_NOTES = [440.00, 523.25, 587.33, 659.25, 783.99, 880.00, 1046.50, 1174.66, 1318.51];

function noiseBuffer(seconds) {
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
    }
    return buffer;
}

// rounds every sample to a few levels: instant 8-bit grit
function bitcrusher(levels) {
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
        const x = (i / (curve.length - 1)) * 2 - 1;
        curve[i] = Math.round(x * levels) / levels;
    }
    shaper.curve = curve;
    return shaper;
}

function setUp() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();

    master = ctx.createGain();
    master.gain.value = 0;
    const lofi = ctx.createBiquadFilter();
    lofi.type = 'lowpass';
    lofi.frequency.value = 3200;
    master.connect(lofi).connect(ctx.destination);

    // bitcrusher, then an echo that feeds back on itself. The crusher rounds to
    // a few big steps of full volume, which would round quiet sounds to
    // nothing, so turn them up going in and back down coming out
    crushed = ctx.createGain();
    const CRUSH_BOOST = 8;
    const louder = ctx.createGain();
    louder.gain.value = CRUSH_BOOST;
    const crusher = bitcrusher(6);
    const quieter = ctx.createGain();
    quieter.gain.value = 1 / CRUSH_BOOST;
    const echo = ctx.createDelay(1);
    echo.delayTime.value = 0.38;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.35;
    crushed.connect(louder).connect(crusher).connect(quieter);
    quieter.connect(master);
    quieter.connect(echo);
    echo.connect(feedback).connect(echo);
    echo.connect(master);

    startPad();
    startWind();
    startCrickets();
    scheduleTwinkle();
}

// ------------------------------------------------------------------ pad

function startPad() {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 700;
    filter.connect(master);

    // three voices, each two slightly detuned triangles, gliding between chords
    const voices = [0, 1, 2].map(() => {
        const gain = ctx.createGain();
        gain.gain.value = 0.045;
        gain.connect(filter);
        const oscillators = [-5, 5].map(cents => {
            const osc = ctx.createOscillator();
            osc.type = 'triangle';
            osc.detune.value = cents;
            osc.connect(gain);
            osc.start();
            return osc;
        });
        return oscillators;
    });

    let chord = 0;
    function nextChord() {
        const now = ctx.currentTime;
        PAD_CHORDS[chord].forEach((frequency, i) => {
            voices[i].forEach(osc => {
                osc.frequency.setTargetAtTime(frequency, now, 1.5);
            });
        });
        chord = (chord + 1) % PAD_CHORDS.length;
    }
    nextChord();
    setInterval(nextChord, 12000);
}

// ------------------------------------------------------------------ wind

function startWind() {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer(4);
    noise.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 380;
    band.Q.value = 0.8;
    const gain = ctx.createGain();
    gain.gain.value = 0.025;
    noise.connect(band).connect(gain).connect(master);
    noise.start();

    // a slow wobble so it gusts
    const gust = ctx.createOscillator();
    gust.frequency.value = 0.07;
    const gustDepth = ctx.createGain();
    gustDepth.gain.value = 0.015;
    gust.connect(gustDepth).connect(gain.gain);
    const sweepDepth = ctx.createGain();
    sweepDepth.gain.value = 150;
    gust.connect(sweepDepth).connect(band.frequency);
    gust.start();
}

// ------------------------------------------------------------------ crickets

function startCrickets() {
    [[-0.6, 4400, 0], [0.7, 4700, 0.45]].forEach(([pan, pitch, offset]) => {
        const panner = ctx.createStereoPanner();
        panner.pan.value = pan;
        panner.connect(master);

        function chirp() {
            setTimeout(chirp, 700 + Math.random() * 900);
            if (!on) {
                return;
            }
            const start = ctx.currentTime + 0.05;
            // a chirp is three quick pulses
            for (let pulse = 0; pulse < 3; pulse++) {
                const t = start + pulse * 0.045;
                const osc = ctx.createOscillator();
                osc.frequency.value = pitch;
                const gain = ctx.createGain();
                gain.gain.setValueAtTime(0, t);
                gain.gain.linearRampToValueAtTime(0.006, t + 0.008);
                gain.gain.linearRampToValueAtTime(0, t + 0.03);
                osc.connect(gain).connect(panner);
                osc.start(t);
                osc.stop(t + 0.04);
            }
        }
        setTimeout(chirp, offset * 1000);
    });
}

// ------------------------------------------------------------------ twinkles

function blip(frequency, length, volume, type) {
    const t = ctx.currentTime + 0.02;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = frequency;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(crushed);
    osc.start(t);
    osc.stop(t + length + 0.05);
    return { osc, t };
}

function scheduleTwinkle() {
    setTimeout(scheduleTwinkle, 2000 + Math.random() * 4500);
    if (!on) {
        return;
    }
    const note = TWINKLE_NOTES[Math.floor(Math.random() * TWINKLE_NOTES.length)];
    blip(note, 1.2, 0.03, 'square');
}

// ------------------------------------------------------------------ outside

export function shootingStar() {
    if (!on) {
        return;
    }
    const { osc, t } = blip(1800, 0.9, 0.025, 'triangle');
    osc.frequency.exponentialRampToValueAtTime(500, t + 0.8);
}

// a big meteor: a roar that builds as it comes down
export function meteorRoar(seconds) {
    if (!on) {
        return;
    }
    const t = ctx.currentTime;
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer(seconds + 0.5);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(250, t);
    filter.frequency.exponentialRampToValueAtTime(1800, t + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.1, t + seconds);
    gain.gain.linearRampToValueAtTime(0, t + seconds + 0.12);
    noise.connect(filter).connect(gain).connect(master);
    noise.start(t);
    noise.stop(t + seconds + 0.5);
}

// and when it lands: a deep crunchy thud, then a long rumble echoing off the hills
export function meteorBoom() {
    if (!on) {
        return;
    }
    const t = ctx.currentTime;
    const thud = ctx.createOscillator();
    thud.frequency.setValueAtTime(90, t);
    thud.frequency.exponentialRampToValueAtTime(28, t + 1.5);
    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.0001, t);
    thudGain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, t + 2.5);
    thud.connect(thudGain).connect(master);
    thud.start(t);
    thud.stop(t + 2.6);

    const rumble = ctx.createBufferSource();
    rumble.buffer = noiseBuffer(6);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(700, t);
    filter.frequency.exponentialRampToValueAtTime(90, t + 5);
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.setValueAtTime(0.0001, t);
    rumbleGain.gain.exponentialRampToValueAtTime(0.3, t + 0.05);
    rumbleGain.gain.exponentialRampToValueAtTime(0.0001, t + 5.5);
    rumble.connect(filter).connect(rumbleGain);
    rumbleGain.connect(master);
    const echoSend = ctx.createGain();
    echoSend.gain.value = 0.25;
    rumbleGain.connect(echoSend).connect(crushed);
    rumble.start(t);
    rumble.stop(t + 6);
}

// a goose, far off: a short nasal two-note honk, a bit 8-bit
export function gooseHonk(pan, loudness) {
    if (!on) {
        return;
    }
    const t = ctx.currentTime + 0.02;
    const pitch = 290 + Math.random() * 80;
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    panner.connect(crushed);
    const notes = Math.random() < 0.6 ? 2 : 1;
    for (let n = 0; n < notes; n++) {
        const start = t + n * 0.17;
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(pitch * (n ? 0.86 : 1), start);
        osc.frequency.exponentialRampToValueAtTime(pitch * (n ? 0.78 : 0.9), start + 0.12);
        const nasal = ctx.createBiquadFilter();
        nasal.type = 'bandpass';
        nasal.frequency.value = 1100;
        nasal.Q.value = 3;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(0.1 * loudness, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.13);
        osc.connect(nasal).connect(gain).connect(panner);
        osc.start(start);
        osc.stop(start + 0.15);
    }
}

// turn the sound on or off. Browsers only let it actually start from a tap,
// click or key press, so call this from one of those
export function setSound(wanted) {
    if (!ctx) {
        if (!wanted) {
            return;
        }
        setUp();
    }
    on = wanted;
    if (on) {
        ctx.resume().catch(() => {});
    } else {
        // once it has faded out, stop the audio clock to save battery
        setTimeout(() => { if (!on) ctx.suspend(); }, 2500);
    }
    master.gain.setTargetAtTime(on ? 0.8 : 0, ctx.currentTime, 0.4);
}

// whether sound is actually coming out, not just wanted
export function soundRunning() {
    return !!ctx && on && ctx.state === 'running';
}
