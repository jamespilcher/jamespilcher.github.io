const STANDARD_SPEEDS = [100 / 3, 45, 78];
const AVERAGE_WINDOW_MS = 2000;
const MAX_DEVIATION_PERCENT = 5;
const IN_TUNE_PERCENT = 0.5;
const NO_GYRO_TIMEOUT_MS = 1500;
const GRAPH_POINT_WINDOW_MS = 100;
const GRAPH_HISTORY_MS = 8000;
const MIN_GRAPH_RANGE_PERCENT = 0.5;

const dial = document.getElementById('dialCanvas');
const graph = document.getElementById('graphCanvas');
const startButton = document.getElementById('startButton');
const statusText = document.getElementById('status');

let samples = [];
let graphPoints = [];
let gotGyroReading = false;

function resizeCanvases() {
    for (const canvas of [dial, graph]) {
        const rect = canvas.getBoundingClientRect();
        canvas.width = rect.width;
        canvas.height = rect.height;
    }
}

// Browsers disagree on which of alpha, beta and gamma is the axis out of the screen, so this uses the
// length of the whole rotation vector. On a platter the phone only spins about one axis, so the length is
// the spin rate in degrees per second. One revolution is 360 degrees, so RPM = degrees per second / 6.
function onMotion(event) {
    const rate = event.rotationRate;
    if (!rate || rate.alpha === null || rate.alpha === undefined) return;
    gotGyroReading = true;

    const degreesPerSecond = Math.hypot(rate.alpha, rate.beta || 0, rate.gamma || 0);
    const now = performance.now();
    samples.push({ time: now, rpm: degreesPerSecond / 6 });
    samples = samples.filter((s) => now - s.time <= Math.max(AVERAGE_WINDOW_MS, GRAPH_POINT_WINDOW_MS));
}

function averageRpm(windowMs = AVERAGE_WINDOW_MS) {
    const now = performance.now();
    const recent = samples.filter((s) => now - s.time <= windowMs);
    if (recent.length === 0) return 0;
    return recent.reduce((sum, s) => sum + s.rpm, 0) / recent.length;
}

function recordGraphPoint() {
    const now = performance.now();
    graphPoints.push({ time: now, rpm: averageRpm(GRAPH_POINT_WINDOW_MS) });
    graphPoints = graphPoints.filter((p) => now - p.time <= GRAPH_HISTORY_MS);
}

// Unweighted wow and flutter: the RMS speed variation around the mean over the graph history, in percent.
function wowFlutterPercent() {
    if (graphPoints.length < 2) return 0;
    const mean = graphPoints.reduce((sum, p) => sum + p.rpm, 0) / graphPoints.length;
    if (mean === 0) return 0;
    const meanSquare = graphPoints.reduce((sum, p) => sum + ((p.rpm - mean) / mean) ** 2, 0) / graphPoints.length;
    return Math.sqrt(meanSquare) * 100;
}

function drawGraph(active) {
    const ctx = graph.getContext('2d');
    const w = graph.width;
    const h = graph.height;
    ctx.clearRect(0, 0, w, h);

    const rpm = averageRpm();
    const spinning = active && rpm > 10;
    const target = nearestSpeed(rpm);
    const deviations = spinning ? graphPoints.map((p) => ((p.rpm - target) / target) * 100) : [];
    const range = Math.max(MIN_GRAPH_RANGE_PERCENT, ...deviations.map((d) => Math.abs(d) * 1.2));
    const toY = (deviation) => h / 2 - (deviation / range) * (h / 2);

    ctx.strokeStyle = '#999';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    if (deviations.length > 1) {
        const now = performance.now();
        ctx.strokeStyle = '#c62828';
        ctx.lineWidth = 2;
        ctx.beginPath();
        graphPoints.forEach((p, i) => {
            const x = w - ((now - p.time) / GRAPH_HISTORY_MS) * w;
            if (i === 0) ctx.moveTo(x, toY(deviations[i]));
            else ctx.lineTo(x, toY(deviations[i]));
        });
        ctx.stroke();
    }

    ctx.fillStyle = '#000';
    ctx.font = '12px Arial';
    ctx.textAlign = 'left';
    ctx.fillText(`+${range.toFixed(2)}%`, 4, 14);
    ctx.fillText(`-${range.toFixed(2)}%`, 4, h - 6);
    ctx.fillText(spinning ? `${formatSpeed(target)} rpm` : '', 4, h / 2 - 4);

    ctx.font = '16px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(spinning ? `wow/flutter: ${wowFlutterPercent().toFixed(2)}%` : 'wow/flutter: --', w / 2, 18);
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
    if (gotGyroReading) {
        statusText.textContent = averageRpm() > 10 ? '' : 'Gyro is working. Waiting for the platter to spin.';
    }
    recordGraphPoint();
    drawDial(true);
    drawGraph(true);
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
    resizeCanvases();
    drawDial(startButton.disabled);
    drawGraph(startButton.disabled);
});
resizeCanvases();
drawDial(false);
drawGraph(false);
