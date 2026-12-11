// =========================================================================
// live_lab.js
// Live Microphone Web Audio 3D FFT Classifier (Mode 6) & CTFS/CTFT Audio Synth
// =========================================================================

let audioCtx = null;
let micStream = null;
let micAnalyser = null;
let micTimeBuf = null;
let micFreqBuf = null;
let isMicActive = false;

let synthLiveMode = 'tone';   // 'tone' | 'clap' | 'chord'
let synthClapTimestamp = 0;

function ensureAudioContext() {
    if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') {
        audioCtx.resume();
    }
    return audioCtx;
}

async function toggleLiveMic() {
    const btn = document.getElementById('btn_mic_toggle');
    const st = document.getElementById('mic_status_text');

    if (isMicActive) {
        if (micStream) {
            micStream.getTracks().forEach(tr => tr.stop());
            micStream = null;
        }
        isMicActive = false;
        btn.innerText = "🎙️ Start Mic";
        btn.classList.remove('mic-live-btn');
        st.innerText = "Microphone stopped. Using instant synthetic demo signal.";
        return;
    }

    try {
        const ctx = ensureAudioContext();
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const src = ctx.createMediaStreamSource(micStream);
        micAnalyser = ctx.createAnalyser();
        micAnalyser.fftSize = 1024;
        micAnalyser.smoothingTimeConstant = 0.72;
        src.connect(micAnalyser);

        micTimeBuf = new Float32Array(micAnalyser.fftSize);
        micFreqBuf = new Uint8Array(micAnalyser.frequencyBinCount);
        isMicActive = true;

        btn.innerText = "⏹ Stop Mic";
        btn.classList.add('mic-live-btn');
        st.innerText = "LIVE MIC ACTIVE: Hum a steady note (Periodic) or clap once (Non-Periodic)!";
    } catch (err) {
        isMicActive = false;
        st.innerText = "Mic permission unavailable — use Demo Tone / Clap / Chord buttons above!";
    }
}

function triggerSyntheticDemo(type) {
    if (isMicActive) toggleLiveMic();
    synthLiveMode = type;
    synthClapTimestamp = performance.now() * 0.001;

    const st = document.getElementById('mic_status_text');
    if (type === 'tone') {
        st.innerText = "Demo: Pure 220 Hz + Harmonics → Sharp Periodic CTFS Spikes!";
        playQuickDemoSound('tone');
    } else if (type === 'clap') {
        st.innerText = "Demo: Impulse Hand Clap → Broadband Continuous Non-Periodic CTFT!";
        playQuickDemoSound('clap');
    } else {
        st.innerText = "Demo: Harmonic Triad (f0, 1.5f0, 2f0) → Multi-Spike Periodic CTFS!";
        playQuickDemoSound('chord');
    }
}

function getLiveAudioFrame(tSec) {
    const timePts = new Float32Array(128);
    const freqMags = new Float32Array(96);

    if (isMicActive && micAnalyser) {
        micAnalyser.getFloatTimeDomainData(micTimeBuf);
        micAnalyser.getByteFrequencyData(micFreqBuf);

        const stepT = Math.floor(micTimeBuf.length / timePts.length);
        for (let i = 0; i < timePts.length; i++) {
            timePts[i] = micTimeBuf[i * stepT] * 2.2;
        }
        for (let i = 0; i < freqMags.length; i++) {
            freqMags[i] = micFreqBuf[i] / 255.0;
        }
    } else {
        const dtClap = tSec - synthClapTimestamp;
        if (synthLiveMode === 'clap') {
            const env = Math.exp(-3.2 * (dtClap % 1.8));
            for (let i = 0; i < timePts.length; i++) {
                const u = i / timePts.length;
                const burst = Math.exp(-Math.pow((u - 0.5) / 0.07, 2));
                const n = Math.sin(i * 19.7 + tSec * 40) * 0.5 + Math.cos(i * 37.3 - tSec * 25) * 0.5;
                timePts[i] = burst * n * (0.45 + 0.55 * env);
            }
            for (let i = 0; i < freqMags.length; i++) {
                const u = i / freqMags.length;
                const ripple = 0.72 + 0.22 * Math.sin(i * 0.65 + tSec * 6.0) * Math.cos(i * 0.25);
                const roll = Math.exp(-0.9 * u);
                freqMags[i] = Math.max(0.06, roll * ripple * (0.55 + 0.45 * env));
            }
        } else if (synthLiveMode === 'chord') {
            for (let i = 0; i < timePts.length; i++) {
                const u = (i / timePts.length) * 2 * Math.PI;
                timePts[i] = 0.55 * Math.sin(4 * u + tSec * 12) +
                             0.35 * Math.sin(6 * u + tSec * 18) +
                             0.25 * Math.sin(8 * u + tSec * 24);
            }
            for (let i = 0; i < freqMags.length; i++) {
                const p1 = Math.exp(-Math.pow((i - 16) / 1.1, 2)) * 0.95;
                const p2 = Math.exp(-Math.pow((i - 24) / 1.1, 2)) * 0.68;
                const p3 = Math.exp(-Math.pow((i - 32) / 1.1, 2)) * 0.50;
                const p4 = Math.exp(-Math.pow((i - 48) / 1.2, 2)) * 0.28;
                freqMags[i] = Math.min(1.0, p1 + p2 + p3 + p4 + 0.008);
            }
        } else {
            for (let i = 0; i < timePts.length; i++) {
                const u = (i / timePts.length) * 2 * Math.PI;
                timePts[i] = 0.72 * Math.sin(5 * u + tSec * 14) +
                             0.28 * Math.sin(10 * u + tSec * 28) +
                             0.12 * Math.sin(15 * u + tSec * 42);
            }
            for (let i = 0; i < freqMags.length; i++) {
                const p1 = Math.exp(-Math.pow((i - 20) / 1.0, 2)) * 0.98;
                const p2 = Math.exp(-Math.pow((i - 40) / 1.0, 2)) * 0.42;
                const p3 = Math.exp(-Math.pow((i - 60) / 1.0, 2)) * 0.22;
                freqMags[i] = Math.min(1.0, p1 + p2 + p3 + 0.006);
            }
        }
    }

    const powerBins = new Float32Array(freqMags.length);
    for (let i = 0; i < freqMags.length; i++) {
        powerBins[i] = freqMags[i] * freqMags[i];
    }
    const stats = computeSpectralFlatness(powerBins);
    return { timePts, freqMags, sfm: stats.sfm, periodicityPct: stats.periodicityPct };
}

function playQuickDemoSound(kind) {
    const ctx = ensureAudioContext();
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.18, now);
    master.connect(ctx.destination);

    if (kind === 'clap') {
        const len = Math.floor(ctx.sampleRate * 0.22);
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
            data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.032));
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(master);
        src.start(now);
    } else {
        const freqs = (kind === 'chord') ? [220, 330, 440] : [220, 440, 660];
        const amps = (kind === 'chord') ? [0.5, 0.35, 0.25] : [0.65, 0.25, 0.12];
        freqs.forEach((f, idx) => {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.frequency.setValueAtTime(f, now);
            g.gain.setValueAtTime(0.001, now);
            g.gain.linearRampToValueAtTime(amps[idx], now + 0.04);
            g.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
            osc.connect(g);
            g.connect(master);
            osc.start(now);
            osc.stop(now + 0.9);
        });
    }
}

function playAudioPreview(kind) {
    const ctx = ensureAudioContext();
    const now = ctx.currentTime;
    const p = readParams();

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.20, now);
    master.connect(ctx.destination);

    if (kind === 'periodic') {
        const maxH = Math.min(24, Math.max(8, p.N));
        const real = new Float32Array(maxH + 1);
        const imag = new Float32Array(maxH + 1);
        const w0 = (2 * Math.PI) / p.T0;
        for (let k = 1; k <= maxH; k++) {
            real[k] = calculateSinglePulseCTFT(k * w0, p.A, p.tau, p.shape, p.wc) / p.T0;
            imag[k] = 0.0;
        }

        const wave = ctx.createPeriodicWave(real, imag);
        const osc = ctx.createOscillator();
        osc.setPeriodicWave(wave);
        osc.frequency.setValueAtTime(220.0 * (4.0 / Math.max(2.0, p.T0)), now);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, now);
        env.gain.linearRampToValueAtTime(0.85, now + 0.05);
        env.gain.setValueAtTime(0.85, now + 0.80);
        env.gain.exponentialRampToValueAtTime(0.001, now + 1.05);

        osc.connect(env);
        env.connect(master);
        osc.start(now);
        osc.stop(now + 1.1);
    } else {
        const centers = getNonPeriodicCenters(p.K, p.d1, p.d2, p.d3);
        const tMin = centers[0];
        centers.forEach(c => {
            const offsetSec = (c - tMin) * 0.14;
            const dur = Math.max(0.03, p.tau * 0.045);
            const len = Math.floor(ctx.sampleRate * dur);
            const buf = ctx.createBuffer(1, len, ctx.sampleRate);
            const data = buf.getChannelData(0);
            for (let i = 0; i < len; i++) {
                const u = (i / len) - 0.5;
                const env = evaluateSinglePulse(u * p.tau, p.A, p.tau, p.shape, p.wc);
                data[i] = env * (0.55 * Math.sin(2 * Math.PI * 520 * (i / ctx.sampleRate)) + 0.45 * (Math.random() * 2 - 1));
            }
            const src = ctx.createBufferSource();
            src.buffer = buf;
            src.connect(master);
            src.start(now + offsetSec);
        });
    }
}
