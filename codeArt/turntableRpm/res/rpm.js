const STANDARD_SPEEDS = [100 / 3, 45, 78];
const AVERAGE_WINDOW_MS = 2000;
const MAX_DEVIATION_PERCENT = 5;
const IN_TUNE_PERCENT = 0.5;
const NO_GYRO_TIMEOUT_MS = 1500;

const dial = document.getElementById('dialCanvas');
const startButton = document.getElementById('startButton');
const statusText = document.getElementById('status');

let samples = [];
let gotGyroReading = false;

function resizeDial() {
    const rect = dial.getBoundingClientRect();
    dial.width = rect.width;
    dial.height = rect.height;
}

// rotationRate.alpha is the spin around the axis coming out of the screen, in degrees per second.
// One revolution is 360 degrees, so RPM = degrees per second * 60 / 360.
function onMotion(event) {
    const alpha = event.rotationRate && event.rotationRate.alpha;
    if (alpha === null || alpha === undefined) return;
    gotGyroReading = true;

    const now = performance.now();
    samples.push({ time: now, rpm: Math.abs(alpha) / 6 });
    samples = samples.filter((s) => now - s.time <= AVERAGE_WINDOW_MS);
}

function averageRpm() {
    if (samples.length === 0) return 0;
    return samples.reduce((sum, s) => sum + s.rpm, 0) / samples.length;
}

function nearestSpeed(rpm) {
    return STANDARD_SPEEDS.reduce((best, speed) =>
        Math.abs(speed - rpm) < Math.abs(best - rpm) ? speed : best
    );
}

function formatSpeed(speed) {
    return speed === 100 / 3 ? '33⅓' : String(speed);
}

function drawDial(active) {
    const ctx = dial.getContext('2d');
    const w = dial.width;
    const h = dial.height;
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h * 0.77;
    const radius = Math.min(w * 0.41, h * 0.55);
    const sweep = Math.PI / 2.2;

    const rpm = averageRpm();
    const target = nearestSpeed(rpm);
    const deviation = ((rpm - target) / target) * 100;
    const spinning = active && rpm > 10;

    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, -Math.PI / 2 - sweep, -Math.PI / 2 + sweep);
    ctx.stroke();

    // A tick every 1%, with a heavier one at exactly on speed
    for (let t = -MAX_DEVIATION_PERCENT; t <= MAX_DEVIATION_PERCENT; t++) {
        const a = -Math.PI / 2 + (t / MAX_DEVIATION_PERCENT) * sweep;
        const inner = radius - (t === 0 ? 16 : 10);
        ctx.strokeStyle = t === 0 ? '#000' : '#999';
        ctx.lineWidth = t === 0 ? 3 : 1;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
        ctx.lineTo(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
        ctx.stroke();
    }

    const clamped = Math.max(-MAX_DEVIATION_PERCENT, Math.min(MAX_DEVIATION_PERCENT, spinning ? deviation : 0));
    const needleAngle = -Math.PI / 2 + (clamped / MAX_DEVIATION_PERCENT) * sweep;
    ctx.strokeStyle = spinning ? (Math.abs(deviation) < IN_TUNE_PERCENT ? '#2e7d32' : '#c62828') : '#bbb';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(needleAngle) * (radius - 20), cy + Math.sin(needleAngle) * (radius - 20));
    ctx.stroke();

    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(cx, cy, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('slow', cx - radius * 0.75, cy + 4);
    ctx.fillText('fast', cx + radius * 0.75, cy + 4);

    ctx.font = 'bold 32px Arial';
    ctx.fillText(spinning ? rpm.toFixed(2) : '--', cx, cy - radius * 0.55);

    ctx.font = '16px Arial';
    const sign = deviation > 0 ? '+' : '';
    const detail = spinning ? `${formatSpeed(target)} rpm  ${sign}${deviation.toFixed(1)}%` : 'rpm';
    ctx.fillText(detail, cx, cy - radius * 0.55 + 22);
}

function loop() {
    drawDial(true);
    requestAnimationFrame(loop);
}

async function start() {
    // iOS only sends motion events after the user grants permission from a tap
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
        if (await DeviceMotionEvent.requestPermission() !== 'granted') {
            statusText.textContent = 'Motion access was denied, so the gyro cannot be read.';
            return;
        }
    }

    startButton.disabled = true;
    startButton.textContent = 'listening';
    window.addEventListener('devicemotion', onMotion);
    requestAnimationFrame(loop);

    setTimeout(() => {
        if (!gotGyroReading) {
            statusText.textContent = 'No gyroscope found. Open this page on a phone.';
        }
    }, NO_GYRO_TIMEOUT_MS);
}

startButton.addEventListener('click', start);
window.addEventListener('resize', () => {
    resizeDial();
    drawDial(startButton.disabled);
});
resizeDial();
drawDial(false);
