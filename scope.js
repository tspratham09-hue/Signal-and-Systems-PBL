// =========================================================================
// scope.js · High-DPI Professional 2D Reference Oscilloscope
// Overrides draw2DScope() from app_3d.js (load AFTER app_3d.js).
// Fixes included:
//  * High-DPI crispness on scaled screens (devicePixelRatio)
//  * Clean unit placement in header (no overlap with tick labels 6 / 20)
//  * Proper vertical scaling so max amplitude A = 2.0 never clips titles
//  * Safe Mode 6 (Live Mic) wrapper so canvas DPI never breaks live audio scope
//  * Auto-repaints on initial page load
// =========================================================================

function draw2DScope(A, T0, tau, K, d1, d2, d3, t0, wc, shape, wMin, wMax, showBandHighlight, pal) {
    const canvas = document.getElementById('scopeCanvas');
    if (!canvas) return;

    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth || 390;
    const H = canvas.clientHeight || 155;
    const bw = Math.round(W * dpr), bh = Math.round(H * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const dark = !isLightMode;
    const ink = dark ? '#8fa3bf' : '#475569';
    const grid = dark ? 'rgba(143,163,191,0.13)' : 'rgba(15,23,42,0.09)';
    const axisCol = dark ? 'rgba(170,186,210,0.55)' : 'rgba(15,23,42,0.45)';
    const panelFill = dark ? 'rgba(255,255,255,0.025)' : 'rgba(15,23,42,0.03)';
    const mono = (px) => `${px}px "IBM Plex Mono", Consolas, monospace`;

    // ----- Layout -----
    const padX = 12, padT = 22, padB = 18, gap = 14;
    const midX = W / 2;
    const plotTop = padT, plotBot = H - padB;
    const plotH = plotBot - plotTop;
    const base = plotTop + plotH * 0.72;               // zero line
    const topRoom = base - plotTop - 5;                // max upward headroom

    const TL = { x0: padX, x1: midX - gap / 2 };       // time panel
    const FR = { x0: midX + gap / 2, x1: W - padX };   // frequency panel

    const tLim = 6.2, wLim = 20.0;
    const tx = t => TL.x0 + ((t + tLim) / (2 * tLim)) * (TL.x1 - TL.x0);
    const fx = w => FR.x0 + ((w + wLim) / (2 * wLim)) * (FR.x1 - FR.x0);

    // ----- Panel backgrounds and clean headers (units on right, no tick collision) -----
    ctx.fillStyle = panelFill;
    ctx.fillRect(TL.x0, plotTop, TL.x1 - TL.x0, plotH);
    ctx.fillRect(FR.x0, plotTop, FR.x1 - FR.x0, plotH);

    ctx.fillStyle = ink;
    ctx.font = mono(9.5);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText('Time x(t)', TL.x0 + 2, 13);
    ctx.fillText('Freq |X(jω)|', FR.x0 + 2, 13);

    ctx.textAlign = 'right';
    ctx.fillText('t (s)', TL.x1 - 2, 13);
    ctx.fillText('ω (rad/s)', FR.x1 - 2, 13);

    // ----- Graticule -----
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    for (const frac of [0.5, 1.0]) {
        const y = base - frac * topRoom;
        ctx.beginPath(); ctx.moveTo(TL.x0, y); ctx.lineTo(TL.x1, y); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(FR.x0, y); ctx.lineTo(FR.x1, y); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const t of [-6, -3, 0, 3, 6]) {
        ctx.beginPath(); ctx.moveTo(tx(t), plotTop); ctx.lineTo(tx(t), plotBot); ctx.stroke();
    }
    for (const w of [-20, -10, 0, 10, 20]) {
        ctx.beginPath(); ctx.moveTo(fx(w), plotTop); ctx.lineTo(fx(w), plotBot); ctx.stroke();
    }

    // Band shading (frequency panel only)
    if (showBandHighlight) {
        const x0 = fx(Math.max(-wLim, wMin)), x1 = fx(Math.min(wLim, wMax));
        if (x1 > x0) {
            ctx.fillStyle = dark ? 'rgba(255,190,11,0.14)' : 'rgba(180,83,9,0.12)';
            ctx.fillRect(x0, plotTop, x1 - x0, base - plotTop);
            ctx.fillStyle = dark ? '#ffbe0b' : '#b45309';
            ctx.font = mono(8.5);
            ctx.textAlign = 'center';
            ctx.fillText(`[${wMin.toFixed(1)}, ${wMax.toFixed(1)}]`, (x0 + x1) / 2, plotTop + 10);
        }
    }

    // Zero axes
    ctx.strokeStyle = axisCol;
    ctx.beginPath(); ctx.moveTo(TL.x0, base); ctx.lineTo(TL.x1, base); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(FR.x0, base); ctx.lineTo(FR.x1, base); ctx.stroke();

    // Tick labels (cleanly spaced along bottom)
    ctx.fillStyle = ink;
    ctx.font = mono(9);
    ctx.textAlign = 'center';
    for (const t of [-6, -3, 0, 3, 6]) ctx.fillText(String(t), tx(t), H - 5);
    for (const w of [-20, -10, 0, 10, 20]) ctx.fillText(String(w), fx(w), H - 5);

    // ----- Time domain: periodic (cyan) and non-periodic (gold) -----
    const timeAt = px => -tLim + (2 * tLim * (px - TL.x0)) / (TL.x1 - TL.x0);
    const ampScale = Math.max(2.05, A * 1.08);
    const ampT = v => base - (v / ampScale) * topRoom;

    ctx.save();
    ctx.beginPath();
    ctx.rect(TL.x0, plotTop, TL.x1 - TL.x0, plotH);
    ctx.clip();

    // Soft gold fill under non-periodic pulses
    ctx.beginPath();
    ctx.moveTo(TL.x0, base);
    for (let px = TL.x0; px <= TL.x1; px++) {
        const v = evaluateNonPeriodicSignal(timeAt(px), t0, A, tau, shape, wc, K, d1, d2, d3);
        ctx.lineTo(px, ampT(v));
    }
    ctx.lineTo(TL.x1, base);
    ctx.closePath();
    ctx.fillStyle = dark ? 'rgba(255,190,11,0.10)' : 'rgba(180,83,9,0.08)';
    ctx.fill();

    // Periodic signal (cyan)
    if (dark) { ctx.shadowBlur = 5; ctx.shadowColor = pal.cyanCSS; }
    ctx.strokeStyle = pal.cyanCSS;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let px = TL.x0; px <= TL.x1; px++) {
        const t = timeAt(px);
        let v = 0;
        for (let m = -3; m <= 3; m++) v += evaluateSinglePulse(t - t0 - m * T0, A, tau, shape, wc);
        if (px === TL.x0) ctx.moveTo(px, ampT(v)); else ctx.lineTo(px, ampT(v));
    }
    ctx.stroke();

    // Non-periodic signal (gold)
    if (dark) { ctx.shadowBlur = 8; ctx.shadowColor = pal.goldCSS; }
    ctx.strokeStyle = pal.goldCSS;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    for (let px = TL.x0; px <= TL.x1; px++) {
        const v = evaluateNonPeriodicSignal(timeAt(px), t0, A, tau, shape, wc, K, d1, d2, d3);
        if (px === TL.x0) ctx.moveTo(px, ampT(v)); else ctx.lineTo(px, ampT(v));
    }
    ctx.stroke();
    ctx.restore();

    // ----- Frequency domain -----
    const refFreq = (shape === 'cosine' || shape === 'damped') ? wc : 0;
    const peakSingle = Math.max(0.2, Math.abs(calculateSinglePulseCTFT(refFreq, A, tau, shape, wc)));
    const peakNP = peakSingle * K;
    const magY = m => base - (m / peakNP) * topRoom;

    ctx.save();
    ctx.beginPath();
    ctx.rect(FR.x0, plotTop, FR.x1 - FR.x0, plotH);
    ctx.clip();

    // Continuous envelope |X_np(jω)| with gradient fill
    const grad = ctx.createLinearGradient(0, plotTop, 0, base);
    grad.addColorStop(0, pal.envCSS + '5a');
    grad.addColorStop(1, pal.envCSS + '05');
    ctx.beginPath();
    ctx.moveTo(FR.x0, base);
    for (let px = FR.x0; px <= FR.x1; px++) {
        const w = -wLim + (2 * wLim * (px - FR.x0)) / (FR.x1 - FR.x0);
        ctx.lineTo(px, magY(calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0).mag));
    }
    ctx.lineTo(FR.x1, base);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    if (dark) { ctx.shadowBlur = 7; ctx.shadowColor = pal.envCSS; }
    ctx.strokeStyle = pal.envCSS;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let px = FR.x0; px <= FR.x1; px++) {
        const w = -wLim + (2 * wLim * (px - FR.x0)) / (FR.x1 - FR.x0);
        const m = calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0).mag;
        if (px === FR.x0) ctx.moveTo(px, magY(m)); else ctx.lineTo(px, magY(m));
    }
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Discrete periodic lines T0·|ck| as stems with dot heads
    const w0 = (2 * Math.PI) / T0;
    const maxK = Math.floor(wLim / w0);
    for (let k = -maxK; k <= maxK; k++) {
        const wk = k * w0;
        const px = fx(wk);
        const pMag = Math.abs(calculateSinglePulseCTFT(wk, A, tau, shape, wc));
        const py = magY(pMag);
        const inBand = showBandHighlight && (wk >= wMin && wk <= wMax);
        const col = inBand ? pal.goldCSS : pal.cyanCSS;

        ctx.strokeStyle = col;
        ctx.lineWidth = 1.25;
        ctx.beginPath(); ctx.moveTo(px, base); ctx.lineTo(px, py); ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(px, py, inBand ? 2.5 : 1.9, 0, 2 * Math.PI); ctx.fill();
    }
    ctx.restore();
}

// Protect Mode 6 (Live Mic) so high-DPI backing size from draw2DScope never clips renderLiveMic3D()
if (typeof renderLiveMic3D === 'function') {
    const _origRenderLiveMic3D = renderLiveMic3D;
    renderLiveMic3D = function (tSec, pal) {
        const canvas = document.getElementById('scopeCanvas');
        if (canvas) {
            if (canvas.width !== 390 || canvas.height !== 155) {
                canvas.width = 390;
                canvas.height = 155;
            }
            const ctx = canvas.getContext('2d');
            ctx.setTransform(1, 0, 0, 1, 0, 0);
        }
        return _origRenderLiveMic3D(tSec, pal);
    };
}

// Immediately repaint on load so the high-DPI scope replaces the initial app_3d.js draw
if (typeof updatePlot === 'function') {
    updatePlot();
}
