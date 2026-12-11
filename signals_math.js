// =========================================================================
// signals_math.js  (v3: proof-grade + Spectral Intelligence Metrics)
// Periodic CTFS, multi-pulse unequal-gap CTFT (K = 1..4 pulses, gaps d1..d3),
// exact closed-form energies, breakpoint-aware Simpson verification,
// Wiener Spectral Flatness (Periodicity Index), and real-time DFT.
// =========================================================================

function sinc(x) {
    if (Math.abs(x) < 1e-9) return 1.0;
    return Math.sin(Math.PI * x) / (Math.PI * x);
}

// Pulse centres for K pulses, symmetric about t = 0.
function getNonPeriodicCenters(K, d1, d2, d3) {
    if (K === 1) return [0.0];
    if (K === 2) return [-d1 / 2, d1 / 2];
    const raw = (K === 3) ? [0.0, d1, d1 + d2] : [0.0, d1, d1 + d2, d1 + d2 + d3];
    const mid = raw[raw.length - 1] / 2;
    return raw.map(v => v - mid);
}

// Kept for compatibility. The ideal pulses below do not use it.
function smoothRect(t, half, edge = 0.015) {
    const a = Math.abs(t);
    if (a <= half - edge) return 1.0;
    if (a >= half + edge) return 0.0;
    const u = (half + edge - a) / (2.0 * edge);
    return u * u * (3.0 - 2.0 * u);
}

// ----- Time-domain single pulse p(t) (ideal, exact CTFT pair) -----
function evaluateSinglePulse(t, A, tau, shape, wc) {
    const half = tau / 2.0;
    switch (shape) {
        case 'rect':       return (Math.abs(t) <= half) ? A : 0.0;
        case 'tri':        return (Math.abs(t) <= half) ? A * (1.0 - Math.abs(t) / half) : 0.0;
        case 'gauss':    { const s = tau * 0.35; return A * Math.exp(-(t * t) / (2 * s * s)); }
        case 'cosine':     return (Math.abs(t) <= half) ? A * Math.cos(wc * t) : 0.0;
        case 'exp':        return A * Math.exp(-(2.5 / tau) * Math.abs(t));
        case 'sinc_pulse': return A * sinc((2.0 * t) / tau);
        case 'damped':     return A * Math.exp(-(1.8 / tau) * Math.abs(t)) * Math.cos(wc * t);
        default:           return 0.0;
    }
}

// x(t) = sum over m of p(t - t0 - c_m)
function evaluateNonPeriodicSignal(t, t0, A, tau, shape, wc, K, d1, d2, d3) {
    const c = getNonPeriodicCenters(K, d1, d2, d3);
    let total = 0.0;
    for (let i = 0; i < c.length; i++) total += evaluateSinglePulse(t - t0 - c[i], A, tau, shape, wc);
    return total;
}

// ----- Analytic CTFT of one pulse, P(jω) -----
function calculateSinglePulseCTFT(w, A, tau, shape, wc) {
    switch (shape) {
        case 'rect':
            return A * tau * sinc((w * tau) / (2 * Math.PI));
        case 'tri': {
            const s = sinc((w * tau) / (4 * Math.PI));
            return 0.5 * A * tau * s * s;
        }
        case 'gauss': {
            const s = tau * 0.35;
            return A * Math.sqrt(2 * Math.PI) * s * Math.exp(-0.5 * s * s * w * w);
        }
        case 'cosine':
            return 0.5 * A * tau * (sinc(((w - wc) * tau) / (2 * Math.PI)) +
                                    sinc(((w + wc) * tau) / (2 * Math.PI)));
        case 'exp': {
            const a = 2.5 / tau;
            return A * 2 * a / (a * a + w * w);
        }
        case 'sinc_pulse': {
            const W = 2 * Math.PI / tau, a = Math.abs(w);
            if (Math.abs(a - W) < 1e-9) return 0.25 * A * tau;
            return (a < W) ? 0.5 * A * tau : 0.0;
        }
        case 'damped': {
            const a = 1.8 / tau;
            return A * (a / (a * a + (w - wc) * (w - wc)) + a / (a * a + (w + wc) * (w + wc)));
        }
        default:
            return 0.0;
    }
}

// ----- Analytic CTFT of the K-pulse signal: X(jω) = P(jω) · Σ e^(-jω(t0 + c_m)) -----
function calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0 = 0.0) {
    const P = calculateSinglePulseCTFT(w, A, tau, shape, wc);
    const c = getNonPeriodicCenters(K, d1, d2, d3);
    let sumCos = 0.0, sumSin = 0.0;
    for (let i = 0; i < c.length; i++) {
        const s = w * (c[i] + t0);
        sumCos += Math.cos(s);
        sumSin -= Math.sin(s);
    }
    const re = P * sumCos;
    const im = P * sumSin;
    return { re, im, mag: Math.hypot(re, im), phase: Math.atan2(im, re) };
}

// ----- Single-pulse facts for the info panel (bandwidth and exact energy) -----
function getWaveformDetails(A, tau, shape, K, wc = 8.0) {
    const A2 = A * A;
    const sig = tau * 0.35;
    const aE = 2.5 / tau;
    const aD = 1.8 / tau;
    const cosTerm = (Math.abs(wc) > 1e-9) ? Math.sin(wc * tau) / (2 * wc) : tau / 2;
    const shapes = {
        rect:       { name: "Rectangular",   f: "A·τ·sinc(ωτ/2π)",                    bw: 4 * Math.PI / tau, e: A2 * tau },
        tri:        { name: "Triangular",    f: "(Aτ/2)·sinc²(ωτ/4π)",                bw: 8 * Math.PI / tau, e: A2 * tau / 3 },
        gauss:      { name: "Gaussian",      f: "A√(2π)σ·exp(−σ²ω²/2)",               bw: 4 / sig,           e: A2 * sig * Math.sqrt(Math.PI) },
        cosine:     { name: "Cosine Burst",  f: "(Aτ/2)[sinc(ω−ωc)+sinc(ω+ωc)]",      bw: 4 * Math.PI / tau, e: A2 * (tau / 2 + cosTerm) },
        exp:        { name: "Exponential",   f: "2Aα/(α²+ω²)",                        bw: 2 * aE,            e: A2 / aE },
        sinc_pulse: { name: "Sinc Pulse",    f: "(Aτ/2)·rect(ω/(2π/τ))",              bw: 4 * Math.PI / tau, e: A2 * tau / 2 },
        damped:     { name: "Damped Cosine", f: "Aα/[α²+(ω−ωc)²] + Aα/[α²+(ω+ωc)²]", bw: 4 * aD,             e: (A2 / 2) * (1 / aD + aD / (aD * aD + wc * wc)) }
    };
    const d = shapes[shape] || shapes.rect;
    const sumFactor = (K === 1) ? "" : ` · Σ(m=1..${K}) e^(−jωτ_m)`;
    return { name: d.name, formula: `X_np(jω) = ${d.f}${sumFactor}`, bw: d.bw, singleEnergy: d.e };
}

// ----- Breakpoint-aware Simpson integration -----
function integrateBetween(f, bps) {
    const e = 1e-9;
    let total = 0.0;
    for (let s = 0; s < bps.length - 1; s++) {
        const a = bps[s], b = bps[s + 1], len = b - a;
        if (len < 1e-12) continue;
        const M = Math.max(64, 2 * Math.ceil(len / 0.02));
        const h = len / M;
        let sum = f(a + e) + f(b - e);
        for (let i = 1; i < M; i++) sum += (i % 2 === 1 ? 4 : 2) * f(a + i * h);
        total += sum * h / 3;
    }
    return total;
}

function pulseBreakpoints(K, d1, d2, d3, tau, t0, L) {
    const pts = [-L, L];
    for (const c of getNonPeriodicCenters(K, d1, d2, d3)) {
        pts.push(c + t0, c + t0 - tau / 2, c + t0 + tau / 2);
    }
    return pts.filter(v => v >= -L && v <= L).sort((a, b) => a - b);
}

// ----- Time-domain energy of the K-pulse signal, E = ∫x(t)² dt -----
function computeNonPeriodicTotalEnergy(A, tau, shape, wc, K, d1, d2, d3, t0 = 0.0) {
    const maxC = Math.max(...getNonPeriodicCenters(K, d1, d2, d3).map(v => Math.abs(v + t0)));
    const L = maxC + (shape === 'sinc_pulse' ? 100.0 : 14.0 * tau) + 2.0;
    const bps = pulseBreakpoints(K, d1, d2, d3, tau, t0, L);
    return integrateBetween(t => {
        const v = evaluateNonPeriodicSignal(t, t0, A, tau, shape, wc, K, d1, d2, d3);
        return v * v;
    }, bps);
}

// ----- Periodic power captured by N harmonics (Parseval for CTFS) -----
function computePeriodicMetrics(A, T0, tau, N, shape, wc, totalPower) {
    if (totalPower <= 1e-9) return { pct: 100.0, mse: 0.0 };
    const w0 = (2 * Math.PI) / T0;
    const c0 = calculateSinglePulseCTFT(0, A, tau, shape, wc) / T0;
    let pCaptured = c0 * c0;
    for (let k = 1; k <= N; k++) {
        const ck = calculateSinglePulseCTFT(k * w0, A, tau, shape, wc) / T0;
        pCaptured += 2.0 * ck * ck;
    }
    return {
        pct: Math.min(100.0, (pCaptured / totalPower) * 100.0),
        mse: Math.max(0.0, totalPower - pCaptured)
    };
}

// ----- Wiener Spectral Flatness (SFM) & Quantitative Periodicity Index -----
// SFM = geometric_mean(power_bins) / arithmetic_mean(power_bins) in [0, 1]
// Periodicity Index = (1 - SFM) * 100%  (near 100% = discrete periodic, low = broadband non-periodic)
function computeSpectralFlatness(powerBins) {
    const eps = 1e-10;
    let sumLog = 0.0, sumLin = 0.0, count = 0;
    for (let i = 0; i < powerBins.length; i++) {
        const p = Math.max(eps, powerBins[i]);
        sumLog += Math.log(p);
        sumLin += p;
        count++;
    }
    if (count === 0 || sumLin <= eps * count) return { sfm: 1.0, periodicityPct: 0.0 };
    const geoMean = Math.exp(sumLog / count);
    const ariMean = sumLin / count;
    const sfm = Math.max(0.0, Math.min(1.0, geoMean / ariMean));
    return { sfm, periodicityPct: (1.0 - sfm) * 100.0 };
}

// ----- Discrete Fourier Transform (DFT) for Real-Time Drawn / Fault Signals -----
function computeRealDFT(samples) {
    const N = samples.length;
    const half = Math.floor(N / 2);
    const bins = [];
    for (let k = 0; k <= half; k++) {
        let re = 0.0, im = 0.0;
        const angleStep = (-2 * Math.PI * k) / N;
        for (let n = 0; n < N; n++) {
            const ang = angleStep * n;
            re += samples[n] * Math.cos(ang);
            im += samples[n] * Math.sin(ang);
        }
        re /= N;
        im /= N;
        const mag = Math.hypot(re, im);
        const phase = Math.atan2(im, re);
        bins.push({ k, re, im, mag, phase });
    }
    return bins;
}

// ----- Periodic harmonic power vs non-periodic spectral energy inside a band -----
function computeFrequencyBandComparison(A, T0, tau, shape, wc, K, d1, d2, d3, wMin, wMax, totalPower, totalEnergy) {
    const w0 = (2 * Math.PI) / T0;
    let harmCount = 0, periodicBandPower = 0.0;
    for (let k = Math.ceil(wMin / w0); k <= Math.floor(wMax / w0); k++) {
        const wk = k * w0;
        if (wk >= wMin - 1e-6 && wk <= wMax + 1e-6) {
            harmCount++;
            const ck = calculateSinglePulseCTFT(wk, A, tau, shape, wc) / T0;
            periodicBandPower += ck * ck;
        }
    }

    const numSteps = 440;
    const dw = (wMax - wMin) / numSteps;
    let npBandEnergy = 0.0, npPeakInBand = 0.0;
    if (dw > 0) {
        for (let i = 0; i <= numSteps; i++) {
            const w = wMin + i * dw;
            const wt = (i === 0 || i === numSteps) ? 0.5 : 1.0;
            const res = calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, 0.0);
            if (res.mag > npPeakInBand) npPeakInBand = res.mag;
            npBandEnergy += wt * res.mag * res.mag * dw;
        }
        npBandEnergy /= (2 * Math.PI);
    }

    const pPct = (totalPower > 1e-9) ? Math.min(100.0, (periodicBandPower / totalPower) * 100.0) : 0.0;
    const ePct = (totalEnergy > 1e-9) ? Math.min(100.0, (npBandEnergy / totalEnergy) * 100.0) : 0.0;
    return { harmCount, periodicBandPower, pPct, npBandEnergy, ePct, npPeakInBand };
}

function updateHarmonicsTable(A, T0, tau, N, t0, shape, wc, K, d1, d2, d3, wMin, wMax) {
    const tbody = document.getElementById('harmonicsTableBody');
    if (!tbody) return;
    tbody.innerHTML = "";
    const w0 = (2 * Math.PI) / T0;
    for (let k = 0; k <= N; k++) {
        const wk = k * w0;
        const ck = Math.abs(calculateSinglePulseCTFT(wk, A, tau, shape, wc)) / T0;
        const np = calculateNonPeriodicCTFT(wk, A, tau, shape, wc, K, d1, d2, d3, t0);
        const inBand = (wk >= wMin && wk <= wMax);
        const row = document.createElement('tr');
        row.innerHTML = `
            <td>k = ${k}</td>
            <td>${wk.toFixed(3)}</td>
            <td>${ck.toFixed(4)}</td>
            <td>${(T0 * ck).toFixed(4)}</td>
            <td>${np.mag.toFixed(4)}</td>
            <td style="color:${inBand ? '#00e5ff' : '#8b949e'};">${inBand ? 'YES' : 'no'}</td>`;
        tbody.appendChild(row);
    }
}

function readParams() {
    const num = (id, d) => { const el = document.getElementById(id); return el ? parseFloat(el.value) : d; };
    const sEl = document.getElementById('pulseShape');
    return {
        shape: sEl ? sEl.value : 'rect',
        A: num('A_slider', 1.0), T0: num('T0_slider', 4.0), tau: num('tau_slider', 0.8),
        N: Math.round(num('N_slider', 11)), K: Math.round(num('K_slider', 4)),
        d1: num('d1_slider', 1.5), d2: num('d2_slider', 2.6), d3: num('d3_slider', 3.9),
        t0: num('t0_slider', 0.0), wc: num('wc_slider', 8.0),
        wMin: num('wmin_slider', 2.0), wMax: num('wmax_slider', 10.0)
    };
}

function downloadText(text, fileName) {
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function exportCurrentCSV() {
    const p = readParams();
    const mode = document.getElementById('viewMode').value;
    let csv = "", fileName = "";
    if (mode === 'freq_band') {
        csv = "Frequency_rad_s,NonPeriodic_Mag_Xnp,SinglePulse_Mag_P,In_Target_Band\n";
        for (let i = -200; i <= 200; i++) {
            const w = (i / 200) * 22.0;
            const np = calculateNonPeriodicCTFT(w, p.A, p.tau, p.shape, p.wc, p.K, p.d1, p.d2, p.d3, p.t0);
            const P = Math.abs(calculateSinglePulseCTFT(w, p.A, p.tau, p.shape, p.wc));
            const inB = (w >= p.wMin && w <= p.wMax) ? 1 : 0;
            csv += `${w.toFixed(4)},${np.mag.toFixed(6)},${P.toFixed(6)},${inB}\n`;
        }
        fileName = `FreqBand_K${p.K}_d1_${p.d1}_d2_${p.d2}_d3_${p.d3}.csv`;
    } else {
        const w0 = (2 * Math.PI) / p.T0;
        csv = "Harmonic_k,Frequency_rad_s,Periodic_CTFS_ck,Periodic_Scaled_T0_ck,NonPeriodic_CTFT_Mag_Xnp,NonPeriodic_Phase_rad\n";
        for (let k = -p.N; k <= p.N; k++) {
            const wk = k * w0;
            const ck = Math.abs(calculateSinglePulseCTFT(wk, p.A, p.tau, p.shape, p.wc)) / p.T0;
            const np = calculateNonPeriodicCTFT(wk, p.A, p.tau, p.shape, p.wc, p.K, p.d1, p.d2, p.d3, p.t0);
            csv += `${k},${wk.toFixed(4)},${ck.toFixed(6)},${(p.T0 * ck).toFixed(6)},${np.mag.toFixed(6)},${np.phase.toFixed(4)}\n`;
        }
        fileName = `Periodic_vs_NonPeriodic_K${p.K}_${p.shape}.csv`;
    }
    downloadText(csv, fileName);
}

// =========================================================================
// NUMERICAL VERIFICATION (Used by Proof Lab in verification.js)
// =========================================================================
function numericalCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0 = 0.0) {
    const maxC = Math.max(...getNonPeriodicCenters(K, d1, d2, d3).map(v => Math.abs(v + t0)));
    const L = (shape === 'sinc_pulse') ? 200.0 : maxC + 14.0 * tau + 2.0;
    const bps = pulseBreakpoints(K, d1, d2, d3, tau, t0, L);
    const x = t => evaluateNonPeriodicSignal(t, t0, A, tau, shape, wc, K, d1, d2, d3);
    const re = integrateBetween(t => x(t) * Math.cos(w * t), bps);
    const im = -integrateBetween(t => x(t) * Math.sin(w * t), bps);
    return { re, im, mag: Math.hypot(re, im) };
}

function verifyAnalyticCTFT(A, tau, shape, wc, K, d1, d2, d3, t0 = 0.0,
                            freqs = [0, 1.0, 2.5, 5.0, 8.0, 12.0, 16.0]) {
    const rows = [];
    let maxErr = 0.0, peak = 0.0;
    for (const w of freqs) {
        const an = calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0);
        const nu = numericalCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0);
        const err = Math.hypot(an.re - nu.re, an.im - nu.im);
        maxErr = Math.max(maxErr, err);
        peak = Math.max(peak, an.mag);
        rows.push({ 'ω (rad/s)': w, 'analytic |X|': an.mag, 'numerical |X|': nu.mag, 'abs error': err });
    }
    return { rows, maxAbsErr: maxErr, maxRelErr: peak > 1e-12 ? maxErr / peak : 0, peak };
}

function verifyPeriodicParseval(A, T0, tau, shape, wc, kMax = 20000) {
    const half = T0 / 2;
    const reps = (shape === 'sinc_pulse') ? 40 : 3;
    const pts = [-half, half];
    for (let m = -reps; m <= reps; m++) pts.push(m * T0 - tau / 2, m * T0, m * T0 + tau / 2);
    const bps = pts.filter(v => v >= -half && v <= half).sort((a, b) => a - b);
    const xt = t => {
        let v = 0.0;
        for (let m = -reps; m <= reps; m++) v += evaluateSinglePulse(t - m * T0, A, tau, shape, wc);
        return v * v;
    };
    const timePower = integrateBetween(xt, bps) / T0;

    const w0 = (2 * Math.PI) / T0;
    const c0 = calculateSinglePulseCTFT(0, A, tau, shape, wc) / T0;
    let freqPower = c0 * c0;
    for (let k = 1; k <= kMax; k++) {
        const ck = calculateSinglePulseCTFT(k * w0, A, tau, shape, wc) / T0;
        freqPower += 2 * ck * ck;
    }
    return {
        timePower,
        freqPower,
        relErr: Math.abs(timePower - freqPower) / Math.max(timePower, 1e-12)
    };
}

function runVerification() {
    const p = readParams();
    const ctft = verifyAnalyticCTFT(p.A, p.tau, p.shape, p.wc, p.K, p.d1, p.d2, p.d3, p.t0);
    const par = verifyPeriodicParseval(p.A, p.T0, p.tau, p.shape, p.wc);
    console.log(`Verification: shape=${p.shape}, K=${p.K}, T0=${p.T0} s, tau=${p.tau} s`);
    console.table(ctft.rows);
    console.table({
        'CTFT max abs error': ctft.maxAbsErr.toExponential(2),
        'CTFT max relative error': ctft.maxRelErr.toExponential(2),
        'Periodic power, time domain (W)': par.timePower.toFixed(6),
        'Periodic power, sum |ck|² (W)': par.freqPower.toFixed(6),
        'Parseval relative error': par.relErr.toExponential(2)
    });
    return { ctft, parseval: par };
}


// =========================================================================
// FAST MEMOIZATION CACHE (Eliminates redundant numerical integration during
// smooth 60 FPS Sweep T0 -> infinity and Sweep N animations!)
// =========================================================================
let _npEnergyCacheKey = "";
let _npEnergyCacheVal = 3.2;

function computeNonPeriodicTotalEnergyCached(A, tau, shape, wc, K, d1, d2, d3, t0 = 0.0) {
    const key = `${A}|${tau}|${shape}|${wc}|${K}|${d1}|${d2}|${d3}|${t0}`;
    if (key === _npEnergyCacheKey) return _npEnergyCacheVal;
    _npEnergyCacheKey = key;
    _npEnergyCacheVal = computeNonPeriodicTotalEnergy(A, tau, shape, wc, K, d1, d2, d3, t0);
    return _npEnergyCacheVal;
}

let _npBandCacheKey = "";
let _npBandCacheVal = { npBandEnergy: 0.0, npPeakInBand: 0.0 };

function computeNonPeriodicBandEnergyCached(A, tau, shape, wc, K, d1, d2, d3, wMin, wMax) {
    const key = `${A}|${tau}|${shape}|${wc}|${K}|${d1}|${d2}|${d3}|${wMin}|${wMax}`;
    if (key === _npBandCacheKey) return _npBandCacheVal;

    const numSteps = 320;
    const dw = (wMax - wMin) / numSteps;
    let npBandEnergy = 0.0, npPeakInBand = 0.0;
    if (dw > 0) {
        for (let i = 0; i <= numSteps; i++) {
            const w = wMin + i * dw;
            const wt = (i === 0 || i === numSteps) ? 0.5 : 1.0;
            const res = calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, 0.0);
            if (res.mag > npPeakInBand) npPeakInBand = res.mag;
            npBandEnergy += wt * res.mag * res.mag * dw;
        }
        npBandEnergy /= (2 * Math.PI);
    }
    _npBandCacheKey = key;
    _npBandCacheVal = { npBandEnergy, npPeakInBand };
    return _npBandCacheVal;
}

function computeFrequencyBandComparisonFast(A, T0, tau, shape, wc, K, d1, d2, d3, wMin, wMax, totalPower, totalEnergy) {
    const w0 = (2 * Math.PI) / T0;
    let harmCount = 0, periodicBandPower = 0.0;
    for (let k = Math.ceil(wMin / w0); k <= Math.floor(wMax / w0); k++) {
        const wk = k * w0;
        if (wk >= wMin - 1e-6 && wk <= wMax + 1e-6) {
            harmCount++;
            const ck = calculateSinglePulseCTFT(wk, A, tau, shape, wc) / T0;
            periodicBandPower += ck * ck;
        }
    }
    const npB = computeNonPeriodicBandEnergyCached(A, tau, shape, wc, K, d1, d2, d3, wMin, wMax);
    const pPct = (totalPower > 1e-9) ? Math.min(100.0, (periodicBandPower / totalPower) * 100.0) : 0.0;
    const ePct = (totalEnergy > 1e-9) ? Math.min(100.0, (npB.npBandEnergy / totalEnergy) * 100.0) : 0.0;
    return {
        harmCount,
        periodicBandPower,
        pPct,
        npBandEnergy: npB.npBandEnergy,
        ePct,
        npPeakInBand: npB.npPeakInBand
    };
}
