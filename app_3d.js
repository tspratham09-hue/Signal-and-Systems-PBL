// =========================================================================
// app_3d.js
// SpectraPulse 3D — High-Performance 60 FPS Laser-Neon Renderer (Three.js r128)
// Optimized for buttery-smooth Sweep T0 → ∞ animations using:
//   * Proper GPU geometry/material disposal (zero memory leaks)
//   * Cached label CanvasTextures & shared unit pillar geometries
//   * InstancedMesh pillar batching (1 draw call for 100+ spectrum pillars!)
//   * Split Static vs. Periodic scene groups in Mode 1 so T0 sweeps skip
//     rebuilding non-periodic waves, CTFT envelopes, and axis labels!
// =========================================================================

const container = document.getElementById('viewer-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x02060f);
scene.fog = new THREE.FogExp2(0x02060f, 0.0075);

const camera = new THREE.PerspectiveCamera(40, container.clientWidth / container.clientHeight, 0.1, 260);
camera.position.set(-26.5, 6.8, 9.5);

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
container.appendChild(renderer.domElement);

const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.target.set(-2.5, 2.4, 1.2);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.update();

// Studio Lighting
const ambientLight = new THREE.AmbientLight(0xffffff, 0.72);
scene.add(ambientLight);

const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
keyLight.position.set(-18, 30, 22);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0x38bdf8, 0.55);
fillLight.position.set(22, 18, -16);
scene.add(fillLight);

// Clean Matte Dark Reference Floor Grid (Zero Floor Reflections)
let gridHelper = new THREE.GridHelper(24, 24, 0x243b63, 0x0f1c33);
gridHelper.position.y = 0.0;
scene.add(gridHelper);

// Split Scene Groups for Ultra-Fast Partial Updates!
// staticGroup holds axes, ticks, non-periodic wave & CTFT in Mode 1 (doesn't rebuild during T0 sweep!)
const staticGroup = new THREE.Group();
scene.add(staticGroup);

// plotGroup holds T0-dependent waves & pillars (or full scene in Modes 2-5)
const plotGroup = new THREE.Group();
scene.add(plotGroup);

// dynamicGroup holds 30fps live audio frames in Mode 6
const dynamicGroup = new THREE.Group();
scene.add(dynamicGroup);

let staticTwinkles = [];
let dynamicTwinkles = [];
let lastStaticSig = "";
let isLightMode = false;
let vivaStepIndex = 0;

// =========================================================================
// SHARED UNIT GEOMETRIES & CACHED TEXTURES (ZERO PER-FRAME ALLOCATION!)
// =========================================================================
const SHARED_CYL_GEO = new THREE.CylinderGeometry(1, 1, 1, 10);
const SHARED_SPH_GEO = new THREE.SphereGeometry(1, 10, 10);
const SHARED_CONE_GEO = new THREE.ConeGeometry(0.16, 0.42, 10);
const SHARED_GEOS = new Set([SHARED_CYL_GEO, SHARED_SPH_GEO, SHARED_CONE_GEO]);

const TEXTURE_CACHE = new Map();

function createGlowSpriteTexture() {
    const size = 96;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const c = size / 2;

    const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.18, 'rgba(255, 255, 255, 0.88)');
    grad.addColorStop(0.42, 'rgba(255, 255, 255, 0.25)');
    grad.addColorStop(0.75, 'rgba(255, 255, 255, 0.05)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(c, 10); ctx.lineTo(c, size - 10);
    ctx.moveTo(10, c); ctx.lineTo(size - 10, c);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    return tex;
}

const GLOW_TEX = createGlowSpriteTexture();

// Proper GPU memory cleanup — disposes non-shared geometries & materials to prevent lag/stutter!
function disposeGroup(group) {
    while (group.children.length > 0) {
        const obj = group.children[0];
        group.remove(obj);
        obj.traverse(child => {
            if (child.geometry && !SHARED_GEOS.has(child.geometry)) {
                child.geometry.dispose();
            }
            if (child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                for (let i = 0; i < mats.length; i++) {
                    // Never dispose cached textures or GLOW_TEX!
                    mats[i].dispose();
                }
            }
        });
    }
}

function addGlowNode(x, y, z, colorHex, baseScale = 0.66, phaseOffset = 0.0, speed = 2.6, targetGrp = plotGroup) {
    const showGlow = document.getElementById('showNeonGlow').checked;
    const showTwinkle = document.getElementById('showTwinkle').checked;
    if ((!showGlow && !showTwinkle) || isLightMode) return;

    const mat = new THREE.SpriteMaterial({
        map: GLOW_TEX,
        color: colorHex,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    sprite.scale.set(baseScale, baseScale, 1);
    targetGrp.add(sprite);

    if (showTwinkle) {
        if (targetGrp === staticGroup) staticTwinkles.push({ sprite, baseScale, phase: phaseOffset, speed });
        else if (targetGrp === plotGroup) dynamicTwinkles.push({ sprite, baseScale, phase: phaseOffset, speed });
    }
}

// =========================================================================
// ULTRA-FAST INSTANCED PILLAR BATCHER (DRAWS 100+ PILLARS IN 4 DRAW CALLS!)
// =========================================================================
const _dummyMatrix = new THREE.Matrix4();
const _dummyPos = new THREE.Vector3();
const _dummyQuat = new THREE.Quaternion();
const _dummyScale = new THREE.Vector3();
const _dummyColor = new THREE.Color();

function renderPillarBatch(pillars, targetGrp = plotGroup, addSprites = true) {
    const count = pillars.length;
    if (count === 0) return;

    const showGlow = document.getElementById('showNeonGlow').checked && !isLightMode;

    if (isLightMode) {
        const cylMat = new THREE.MeshPhongMaterial({ color: 0xffffff, shininess: 60 });
        const capMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
        const cylInst = new THREE.InstancedMesh(SHARED_CYL_GEO, cylMat, count);
        const capInst = new THREE.InstancedMesh(SHARED_SPH_GEO, capMat, count);

        for (let i = 0; i < count; i++) {
            const p = pillars[i];
            const absH = Math.max(0.001, Math.abs(p.h));
            _dummyPos.set(p.x, p.h * 0.5, p.z);
            _dummyScale.set(p.rad, absH, p.rad);
            _dummyMatrix.compose(_dummyPos, _dummyQuat, _dummyScale);
            cylInst.setMatrixAt(i, _dummyMatrix);
            cylInst.setColorAt(i, _dummyColor.setHex(p.shaftCol));

            _dummyPos.set(p.x, p.h, p.z);
            _dummyScale.set(p.rad * 1.5, p.rad * 1.5, p.rad * 1.5);
            _dummyMatrix.compose(_dummyPos, _dummyQuat, _dummyScale);
            capInst.setMatrixAt(i, _dummyMatrix);
        }
        cylInst.instanceMatrix.needsUpdate = true;
        if (cylInst.instanceColor) cylInst.instanceColor.needsUpdate = true;
        capInst.instanceMatrix.needsUpdate = true;
        targetGrp.add(cylInst);
        targetGrp.add(capInst);
        return;
    }

    // Main neon cylinders
    const mainMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: showGlow ? 0.88 : 1.0,
        blending: showGlow ? THREE.AdditiveBlending : THREE.NormalBlending,
        depthWrite: !showGlow
    });
    const mainInst = new THREE.InstancedMesh(SHARED_CYL_GEO, mainMat, count);

    // Core + Halo + Pearl Cap instances
    let coreInst = null, haloInst = null;
    if (showGlow) {
        coreInst = new THREE.InstancedMesh(
            SHARED_CYL_GEO,
            new THREE.MeshBasicMaterial({ color: 0xffffff }),
            count
        );
        haloInst = new THREE.InstancedMesh(
            SHARED_CYL_GEO,
            new THREE.MeshBasicMaterial({
                color: 0xffffff,
                transparent: true,
                opacity: 0.22,
                blending: THREE.AdditiveBlending,
                depthWrite: false
            }),
            count
        );
    }
    const capInst = new THREE.InstancedMesh(
        SHARED_SPH_GEO,
        new THREE.MeshBasicMaterial({ color: 0xffffff }),
        count
    );

    for (let i = 0; i < count; i++) {
        const p = pillars[i];
        const absH = Math.max(0.001, Math.abs(p.h));
        const opScale = (p.op !== undefined && p.op < 0.6) ? 0.55 : 1.0;

        _dummyPos.set(p.x, p.h * 0.5, p.z);
        _dummyScale.set(p.rad, absH, p.rad);
        _dummyMatrix.compose(_dummyPos, _dummyQuat, _dummyScale);
        mainInst.setMatrixAt(i, _dummyMatrix);
        _dummyColor.setHex(p.shaftCol).multiplyScalar(opScale);
        mainInst.setColorAt(i, _dummyColor);

        if (showGlow) {
            _dummyScale.set(p.rad * 0.45, absH, p.rad * 0.45);
            _dummyMatrix.compose(_dummyPos, _dummyQuat, _dummyScale);
            coreInst.setMatrixAt(i, _dummyMatrix);
            coreInst.setColorAt(i, _dummyColor.setHex(p.coreCol).multiplyScalar(opScale));

            _dummyScale.set(p.rad * 1.62, absH, p.rad * 1.62);
            _dummyMatrix.compose(_dummyPos, _dummyQuat, _dummyScale);
            haloInst.setMatrixAt(i, _dummyMatrix);
            haloInst.setColorAt(i, _dummyColor.setHex(p.shaftCol).multiplyScalar(opScale));
        }

        _dummyPos.set(p.x, p.h, p.z);
        _dummyScale.set(p.rad * 1.48, p.rad * 1.48, p.rad * 1.48);
        _dummyMatrix.compose(_dummyPos, _dummyQuat, _dummyScale);
        capInst.setMatrixAt(i, _dummyMatrix);

        // Add subtle starlight sprites on prominent peaks (skip cluttering every micro-pillar when T0 is huge)
        if (addSprites && absH > 0.35 && opScale > 0.8 && (count < 45 || i % 2 === 0)) {
            addGlowNode(p.x, p.h, p.z, p.shaftCol, 0.58, (p.kSeed || i) * 1.37, 2.5, targetGrp);
        }
    }

    mainInst.instanceMatrix.needsUpdate = true;
    if (mainInst.instanceColor) mainInst.instanceColor.needsUpdate = true;
    targetGrp.add(mainInst);

    if (showGlow) {
        coreInst.instanceMatrix.needsUpdate = true;
        if (coreInst.instanceColor) coreInst.instanceColor.needsUpdate = true;
        haloInst.instanceMatrix.needsUpdate = true;
        if (haloInst.instanceColor) haloInst.instanceColor.needsUpdate = true;
        targetGrp.add(coreInst);
        targetGrp.add(haloInst);
    }

    capInst.instanceMatrix.needsUpdate = true;
    targetGrp.add(capInst);
}

// =========================================================================
// LUMINOUS LASER NEON PALETTES
// =========================================================================
const PALETTES = {
    laser: {
        name: "Laser Red, Electric Cyan & Gold",
        envCore:        0xfff2e0,
        envColor:       0xff2800,
        envHalo:        0xff1e00,
        envCSS:         "#ff3b14",
        cyanCore:       0xe6fcff,
        cyanColor:      0x00d9ff,
        cyanHalo:       0x0099ff,
        cyanCSS:        "#00d9ff",
        goldCore:       0xfff9d6,
        goldColor:      0xffb703,
        goldHalo:       0xff9100,
        goldCSS:        "#ffbe0b",
        harmStops:      [0x00e5ff, 0x00c8ff, 0x1eb8ff, 0x00a8ff, 0x00d9ff],
        singleEnv:      0xffbe0b,
        highlight:      0xffe600
    },
    cyber: {
        name: "Hot Magenta, Ice Cyan & Amber",
        envCore:        0xffe6f2,
        envColor:       0xff1e7a,
        envHalo:        0xff0066,
        envCSS:         "#ff2e88",
        cyanCore:       0xe6fcff,
        cyanColor:      0x00f0ff,
        cyanHalo:       0x0099ff,
        cyanCSS:        "#00f0ff",
        goldCore:       0xfff6cc,
        goldColor:      0xffbe0b,
        goldHalo:       0xff8800,
        goldCSS:        "#ffbe0b",
        harmStops:      [0x00f5ff, 0x38bdf8, 0x818cf8, 0xc084fc, 0x00f0ff],
        singleEnv:      0xffbe0b,
        highlight:      0xffe600
    },
    aurora: {
        name: "Neon Emerald, Electric Violet & Gold",
        envCore:        0xe6fff2,
        envColor:       0x00ff87,
        envHalo:        0x00cc66,
        envCSS:         "#00ff87",
        cyanCore:       0xf3e8ff,
        cyanColor:      0xc084fc,
        cyanHalo:       0x9333ea,
        cyanCSS:        "#c084fc",
        goldCore:       0xfff9d6,
        goldColor:      0xfde047,
        goldHalo:       0xf59e0b,
        goldCSS:        "#fde047",
        harmStops:      [0x00ff9d, 0x00e5ff, 0x60a5fa, 0xc084fc, 0x00ff9d],
        singleEnv:      0xfde047,
        highlight:      0xffff66
    }
};

function getActivePalette() {
    const key = document.getElementById('colorTheme') ? document.getElementById('colorTheme').value : 'laser';
    return PALETTES[key] || PALETTES.laser;
}

function sampleColorStops(stops, t) {
    const clamped = Math.max(0, Math.min(1, t));
    const scaled = clamped * (stops.length - 1);
    const idx = Math.min(stops.length - 2, Math.floor(scaled));
    const frac = scaled - idx;
    const c1 = new THREE.Color(stops[idx]);
    const c2 = new THREE.Color(stops[idx + 1]);
    return c1.lerp(c2, frac);
}

// --- Clean 5-Step PBL Guided Presentation Sequence ---
const VIVA_STEPS = [
    {
        title: "1. Overview: 4 Unequal Non-Periodic Waves vs. Periodic Train",
        text: "The fiery red glowing curve is the continuous CTFT magnitude envelope of 4 unequal-gap gold pulses (d1=1.5s, d2=2.6s, d3=3.9s), while electric cyan discrete pillars represent the periodic CTFS harmonics.",
        apply: () => {
            document.getElementById('viewMode').value = 'standard';
            document.getElementById('pulseShape').value = 'rect';
            document.getElementById('K_slider').value = 4;
            document.getElementById('d1_slider').value = 1.5;
            document.getElementById('d2_slider').value = 2.6;
            document.getElementById('d3_slider').value = 3.9;
            document.getElementById('T0_slider').value = 4.0;
            document.getElementById('tau_slider').value = 0.8;
            document.getElementById('N_slider').value = 11;
            document.getElementById('t0_slider').value = 0.0;
            document.getElementById('k_inspect_slider').value = -1;
            document.getElementById('showBandHighlight').checked = false;
            onModeChange();
            changeCamera('3d');
        }
    },
    {
        title: "2. Particular Frequency Band [2.0, 10.0] rad/s Comparator",
        text: "Inside [2.0, 10.0] rad/s, periodic power exists strictly at discrete cyan spikes (zero energy in between), while the 4 unequal-gap non-periodic waves fill the entire band continuously with red interference ripples.",
        apply: () => {
            document.getElementById('viewMode').value = 'freq_band';
            document.getElementById('wmin_slider').value = 2.0;
            document.getElementById('wmax_slider').value = 10.0;
            onModeChange();
            changeCamera('3d');
        }
    },
    {
        title: "3. Theoretical Bridge: Period T0 → ∞ (CTFS Merges to CTFT)",
        text: "Why do they behave differently? As repetition period T0 increases smoothly toward ∞, harmonic spacing ω0 = 2π/T0 shrinks to 0 and discrete cyan lines physically merge into the continuous red CTFT wall.",
        apply: () => {
            document.getElementById('viewMode').value = 'waterfall';
            document.getElementById('K_slider').value = 1;
            document.getElementById('T0_slider').value = 10.0;
            onModeChange();
            changeCamera('3d');
        }
    },
    {
        title: "4. Power Signal (|ck|²) vs. Energy Signal (|X_np(jω)|²)",
        text: "Periodic signals repeat forever with finite average power (discrete cyan power spectrum |ck|², infinite energy), whereas 4 finite unequal-gap non-periodic waves carry finite total energy (continuous red Energy Spectral Density).",
        apply: () => {
            document.getElementById('viewMode').value = 'energy';
            document.getElementById('pulseShape').value = 'gauss';
            document.getElementById('K_slider').value = 4;
            onModeChange();
            changeCamera('3d');
        }
    },
    {
        title: "5. 🎙️ Live Mic Real-Time 3D FFT & Periodicity Classifier",
        text: "Live real-world proof: click 'Start Mic' (or Demo Tone vs. Demo Clap) to watch sound classified in real time using Wiener Spectral Entropy — humming produces cyan CTFS spikes; clapping erupts into a continuous red CTFT burst!",
        apply: () => {
            document.getElementById('viewMode').value = 'live_mic';
            onModeChange();
            changeCamera('3d');
        }
    }
];

function stepViva(delta) {
    vivaStepIndex = (vivaStepIndex + delta + VIVA_STEPS.length) % VIVA_STEPS.length;
    const step = VIVA_STEPS[vivaStepIndex];
    document.getElementById('vivaStepTag').innerText = `Presentation Guide • Step ${vivaStepIndex + 1} / ${VIVA_STEPS.length}`;
    document.getElementById('vivaTitle').innerText = step.title;
    document.getElementById('vivaText').innerText = step.text;
    step.apply();
}

function toggleVivaCard() {
    const card = document.getElementById('vivaCard');
    const btn = document.getElementById('showVivaBtn');
    const hidden = card.style.display === 'none';
    card.style.display = hidden ? 'block' : 'none';
    btn.style.display = hidden ? 'none' : 'block';
}

function setTelemetryHUD(badgeText, badgeClass, mainText) {
    const b = document.getElementById('hudBadge');
    const t = document.getElementById('hudText');
    if (b) {
        b.innerText = badgeText;
        b.className = 'hud-pill ' + badgeClass;
    }
    if (t) t.innerText = mainText;
}

// Edge-aware time sampler for crisp 90° rectangular walls!
function buildTimeSamples(timeLimit, baseCount, edges) {
    const arr = [];
    for (let i = 0; i <= baseCount; i++) {
        arr.push(-timeLimit + (2 * timeLimit * i) / baseCount);
    }
    const eps = 0.002;
    for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        if (e - eps > -timeLimit && e - eps < timeLimit) arr.push(e - eps);
        if (e + eps > -timeLimit && e + eps < timeLimit) arr.push(e + eps);
    }
    arr.sort((a, b) => a - b);
    const clean = [arr[0]];
    for (let i = 1; i < arr.length; i++) {
        if (arr[i] - clean[clean.length - 1] > 1e-4) clean.push(arr[i]);
    }
    return clean;
}

// =========================================================================
// HIGH-SPEED LASER NEON TUBE BUILDER (ADAPTIVE DETAIL FOR 60 FPS SWEEP!)
// =========================================================================
function addNeonTube(points, radius, mainColorHex, options = {}) {
    if (points.length < 2) return;
    const {
        coreColorHex = 0xffffff,
        haloColorHex = mainColorHex,
        opacity = 1.0,
        segMultiplier = 1.0,
        heroGlow = true,
        sharpEdges = false,
        fastMode = false,
        targetGrp = plotGroup
    } = options;

    const showGlow = document.getElementById('showNeonGlow').checked && !isLightMode;
    const radialSegs = fastMode ? 5 : (heroGlow ? 8 : 6);

    let curve;
    let segs;
    if (sharpEdges) {
        curve = new THREE.CurvePath();
        for (let i = 0; i < points.length - 1; i++) {
            curve.add(new THREE.LineCurve3(points[i], points[i + 1]));
        }
        segs = Math.min(points.length, fastMode ? 240 : 380);
    } else {
        curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.14);
        segs = Math.min(Math.floor(points.length * segMultiplier), fastMode ? 120 : 340);
    }

    if (isLightMode) {
        const geo = new THREE.TubeGeometry(curve, segs, radius, radialSegs, false);
        const mat = new THREE.MeshPhongMaterial({
            color: mainColorHex,
            emissive: mainColorHex,
            emissiveIntensity: 0.08,
            shininess: 65,
            transparent: opacity < 1.0,
            opacity: opacity
        });
        targetGrp.add(new THREE.Mesh(geo, mat));
        return;
    }

    // 1. Hot incandescent white-tinted inner core (skip on faint fastMode background waves)
    if (showGlow && (!fastMode || heroGlow)) {
        const coreGeo = new THREE.TubeGeometry(curve, segs, radius * 0.48, Math.max(4, radialSegs - 2), false);
        const coreMat = new THREE.MeshBasicMaterial({
            color: coreColorHex,
            transparent: opacity < 1.0,
            opacity: Math.min(1.0, opacity * 0.94)
        });
        targetGrp.add(new THREE.Mesh(coreGeo, coreMat));
    }

    // 2. Crisp vivid neon body
    const mainGeo = new THREE.TubeGeometry(curve, segs, radius, radialSegs, false);
    const mainMat = new THREE.MeshBasicMaterial({
        color: mainColorHex,
        transparent: true,
        opacity: (showGlow ? 0.88 : 1.0) * opacity,
        blending: showGlow ? THREE.AdditiveBlending : THREE.NormalBlending,
        depthWrite: !showGlow
    });
    targetGrp.add(new THREE.Mesh(mainGeo, mainMat));

    // 3. Smooth tight glow sleeve (hero curves only, prevents background polygon bloat!)
    if (showGlow && heroGlow) {
        const haloGeo = new THREE.TubeGeometry(curve, segs, radius * 1.52, radialSegs, false);
        const haloMat = new THREE.MeshBasicMaterial({
            color: haloColorHex,
            transparent: true,
            opacity: 0.23 * opacity,
            blending: THREE.AdditiveBlending,
            depthWrite: false
        });
        targetGrp.add(new THREE.Mesh(haloGeo, haloMat));
    }
}

function create3DRibbon(points, topColorHex, opacity = 0.20) {
    const vertices = [];
    const colors = [];
    const cTop = new THREE.Color(topColorHex);
    const cBot = new THREE.Color(isLightMode ? 0xe2e8f0 : 0x02060f);

    for (let i = 0; i < points.length - 1; i++) {
        const p1 = points[i];
        const p2 = points[i + 1];
        vertices.push(
            p1.x, 0, p1.z,
            p1.x, p1.y, p1.z,
            p2.x, p2.y, p2.z,
            p1.x, 0, p1.z,
            p2.x, p2.y, p2.z,
            p2.x, 0, p2.z
        );
        colors.push(
            cBot.r, cBot.g, cBot.b,
            cTop.r, cTop.g, cTop.b,
            cTop.r, cTop.g, cTop.b,
            cBot.r, cBot.g, cBot.b,
            cTop.r, cTop.g, cTop.b,
            cBot.r, cBot.g, cBot.b
        );
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const mat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: opacity,
        side: THREE.DoubleSide,
        depthWrite: false
    });
    return new THREE.Mesh(geo, mat);
}

// =========================================================================
// CACHED LABEL & AXIS SPRITE BUILDERS (ZERO PER-FRAME CANVAS REDRAW!)
// =========================================================================
function createMiniTick(text, x, y, z, colorStr, italicSerif = false) {
    const key = `tick|${text}|${colorStr}|${italicSerif}|${isLightMode}`;
    let entry = TEXTURE_CACHE.get(key);
    if (!entry) {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const fontStr = italicSerif
            ? "italic bold 32px Georgia, 'Times New Roman', serif"
            : "bold 26px Georgia, Consolas, serif";
        ctx.font = fontStr;
        const w = Math.ceil(ctx.measureText(text).width) + 22;
        const h = 46;
        canvas.width = w;
        canvas.height = h;
        ctx.font = fontStr;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = isLightMode ? "#1e293b" : colorStr;
        ctx.fillText(text, w / 2, h / 2);

        const tex = new THREE.CanvasTexture(canvas);
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        entry = { tex, aspect: w / h };
        TEXTURE_CACHE.set(key, entry);
    }

    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: entry.tex, transparent: true, depthTest: false }));
    sprite.position.set(x, y, z);
    const sh = italicSerif ? 0.56 : 0.45;
    sprite.scale.set(sh * entry.aspect, sh, 1);
    return sprite;
}

function drawRoundedBadge(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

function addGlowingPillLabel(text, x, y, z, colorStr, scaleSize = 1.42, targetGrp = plotGroup) {
    const key = `pill|${text}|${colorStr}|${isLightMode}`;
    let entry = TEXTURE_CACHE.get(key);
    if (!entry) {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const fontStr = "bold 36px Georgia, 'Segoe UI', serif";
        ctx.font = fontStr;
        const textMetrics = ctx.measureText(text);
        const width = Math.ceil(textMetrics.width) + 84;
        const height = 96;
        canvas.width = width;
        canvas.height = height;

        ctx.font = fontStr;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        if (!isLightMode) {
            ctx.shadowBlur = 16;
            ctx.shadowColor = colorStr;
        }
        ctx.fillStyle = isLightMode ? "rgba(255, 255, 255, 0.94)" : "rgba(6, 12, 24, 0.88)";
        drawRoundedBadge(ctx, 12, 16, width - 24, height - 32, 16);
        ctx.fill();
        ctx.lineWidth = 2.8;
        ctx.strokeStyle = colorStr;
        ctx.stroke();

        ctx.shadowBlur = isLightMode ? 0 : 6;
        ctx.fillStyle = isLightMode ? colorStr : "#ffffff";
        ctx.fillText(text, width / 2, height / 2 + 1);

        const tex = new THREE.CanvasTexture(canvas);
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        entry = { tex, aspect: width / height };
        TEXTURE_CACHE.set(key, entry);
    }

    const spriteHeight = scaleSize * 0.54;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: entry.tex, transparent: true, depthTest: false }));
    sprite.position.set(x, y, z);
    sprite.scale.set(spriteHeight * entry.aspect, spriteHeight, 1);
    targetGrp.add(sprite);
}

function addAmplitudeAxisAndWallGrid(xWall, zMinWall, zMaxWall, yMaxHeight, targetGrp = plotGroup) {
    const axisCol = isLightMode ? 0x334155 : 0xe2e8f0;
    const zAxisPos = zMinWall - 0.55;

    targetGrp.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(xWall, 0, zAxisPos),
            new THREE.Vector3(xWall, yMaxHeight + 0.55, zAxisPos)
        ]),
        new THREE.LineBasicMaterial({ color: axisCol })
    ));

    const cone = new THREE.Mesh(SHARED_CONE_GEO, new THREE.MeshBasicMaterial({ color: axisCol }));
    cone.position.set(xWall, yMaxHeight + 0.65, zAxisPos);
    targetGrp.add(cone);

    targetGrp.add(createMiniTick("Amplitude", xWall, yMaxHeight + 1.25, zAxisPos, "#f8fafc", true));

    targetGrp.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(xWall, 0.02, zAxisPos),
            new THREE.Vector3(xWall, 0.02, zMaxWall + 0.4)
        ]),
        new THREE.LineBasicMaterial({ color: axisCol, transparent: true, opacity: 0.75 })
    ));

    const levels = [
        { lbl: "0", y: 0.08 },
        { lbl: "0.5", y: yMaxHeight * 0.48 },
        { lbl: "1.0", y: yMaxHeight * 0.96 }
    ];
    const dashMat = new THREE.LineDashedMaterial({
        color: isLightMode ? 0x94a3b8 : 0x3b82f6,
        dashSize: 0.25,
        gapSize: 0.25,
        transparent: true,
        opacity: isLightMode ? 0.30 : 0.16
    });

    levels.forEach(lv => {
        targetGrp.add(new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(xWall, lv.y, zAxisPos - 0.25),
                new THREE.Vector3(xWall, lv.y, zAxisPos)
            ]),
            new THREE.LineBasicMaterial({ color: axisCol })
        ));
        targetGrp.add(createMiniTick(lv.lbl, xWall, lv.y, zAxisPos - 0.85, "#e2e8f0", false));

        if (lv.y > 0.2) {
            const hLineGeo = new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(xWall + 0.05, lv.y, zMinWall),
                new THREE.Vector3(xWall + 0.05, lv.y, zMaxWall)
            ]);
            const hLine = new THREE.Line(hLineGeo, dashMat);
            hLine.computeLineDistances();
            targetGrp.add(hLine);
        }
    });

    [-12, -6, 0, 6, 12].forEach(zTick => {
        const vLineGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(xWall + 0.05, 0, zTick),
            new THREE.Vector3(xWall + 0.05, yMaxHeight, zTick)
        ]);
        const vLine = new THREE.Line(vLineGeo, dashMat);
        vLine.computeLineDistances();
        targetGrp.add(vLine);
    });
}

function addUnequalGapBrackets(centers, t0, scaleX, zPos, yTop, colorHex, colorCSS, targetGrp = plotGroup) {
    const showGaps = document.getElementById('showGapLabels').checked;
    if (!showGaps || centers.length < 2) return;

    const lineMat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.80 });
    for (let i = 0; i < centers.length - 1; i++) {
        const cLeft = centers[i] + t0;
        const cRight = centers[i + 1] + t0;
        const gapVal = cRight - cLeft;
        if (cLeft < -6.4 || cRight > 6.4) continue;

        const x1 = cLeft * scaleX;
        const x2 = cRight * scaleX;
        const xMid = 0.5 * (x1 + x2);
        const yBar = yTop + 0.42;

        targetGrp.add(new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(x1, yBar - 0.16, zPos),
                new THREE.Vector3(x1, yBar, zPos),
                new THREE.Vector3(x2, yBar, zPos),
                new THREE.Vector3(x2, yBar - 0.16, zPos)
            ]), lineMat
        ));
        targetGrp.add(createMiniTick(`d${i + 1}=${gapVal.toFixed(1)}s`, xMid, yBar + 0.30, zPos, colorCSS, false));
    }
}

function createCleanBandMarker(xCenter, xWidth, zMin, zMax, pinHeight, colorHex = 0xffbe0b) {
    const group = new THREE.Group();
    const zDepth = Math.max(0.15, zMax - zMin);
    const zMid = 0.5 * (zMin + zMax);

    const floorMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(xWidth, zDepth),
        new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false })
    );
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.set(xCenter, 0.03, zMid);
    group.add(floorMesh);

    const lineMat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.85 });
    const pinMat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.45 });
    const halfW = xWidth / 2.0;

    [zMin, zMax].forEach(zEdge => {
        group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(xCenter - halfW, 0.05, zEdge),
            new THREE.Vector3(xCenter + halfW, 0.05, zEdge)
        ]), lineMat));
        group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(xCenter - halfW, 0.05, zEdge),
            new THREE.Vector3(xCenter - halfW, pinHeight, zEdge)
        ]), pinMat));
        group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(xCenter + halfW, 0.05, zEdge),
            new THREE.Vector3(xCenter + halfW, pinHeight, zEdge)
        ]), pinMat));
    });
    return group;
}

function addAxisTicks(isTimeAxis, fixedCoord, limitVal, scaleFactor, colorHex, targetGrp = plotGroup) {
    const railMat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.60 });
    const ticks = isTimeAxis ? [-6, -4, -2, 0, 2, 4, 6] : [-20, -10, 0, 10, 20];

    if (isTimeAxis) {
        targetGrp.add(new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(-12, 0.02, fixedCoord),
                new THREE.Vector3(12, 0.02, fixedCoord)
            ]), railMat
        ));
        ticks.forEach(val => {
            targetGrp.add(createMiniTick(`${val}s`, val * scaleFactor, -0.38, fixedCoord + 0.55, "#e2e8f0", false));
        });
    } else {
        ticks.forEach(val => {
            targetGrp.add(createMiniTick(`${val}`, fixedCoord - 0.50, -0.38, val * scaleFactor, "#e2e8f0", false));
        });
    }
}

function onModeChange() {
    const mode = document.getElementById('viewMode').value;
    const isCore = ['standard', 'freq_band', 'waterfall', 'phasor', 'energy'].includes(mode);

    document.getElementById('mic_controls').style.display = (mode === 'live_mic') ? 'block' : 'none';
    document.getElementById('core_shape_group').style.display = isCore ? 'block' : 'none';
    document.getElementById('core_gap_group').style.display = isCore ? 'block' : 'none';
    document.getElementById('core_param_group').style.display = isCore ? 'block' : 'none';
    document.getElementById('band_controls_group').style.display = (mode === 'standard' || mode === 'freq_band') ? 'block' : 'none';

    document.getElementById('showBandHighlight').checked = (mode === 'freq_band');
    lastStaticSig = "";
    updatePlot();
}

function updateLegend(mode, K, wMin, wMax, pal) {
    const box = document.getElementById('legendBox');
    if (!box) return;

    const swatch = (col) =>
        `<span class="neon-line-swatch" style="background:${col}; box-shadow:0 0 10px ${col};"></span>`;

    if (mode === 'live_mic') {
        box.innerHTML = `
            <div class="legend-row">${swatch(pal.cyanCSS)}<span>Periodic Harmonic Peaks (CTFS)</span></div>
            <div class="legend-row">${swatch(pal.envCSS)}<span>Broadband Non-Periodic Burst (CTFT)</span></div>
            <div class="legend-row">${swatch(pal.goldCSS)}<span>Live Captured Waveform x(t)</span></div>
        `;
    } else if (mode === 'freq_band') {
        box.innerHTML = `
            <div class="legend-row">${swatch(pal.envCSS)}<span>Continuous CTFT |X_np(jω)|</span></div>
            <div class="legend-row">${swatch(pal.cyanCSS)}<span>Periodic Harmonics (T0·|ck|)</span></div>
            <div class="legend-row">${swatch(pal.goldCSS)}<span>Target Band [${wMin.toFixed(1)}, ${wMax.toFixed(1)}]</span></div>
        `;
    } else {
        box.innerHTML = `
            <div class="legend-row">${swatch(pal.envCSS)}<span>Magnitude Envelope |X_np(jω)|</span></div>
            <div class="legend-row">${swatch(pal.cyanCSS)}<span>Periodic &amp; Modulated Harmonics</span></div>
            <div class="legend-row">${swatch(pal.goldCSS)}<span>${K} Non-Periodic Pulses &amp; Synthesis</span></div>
        `;
    }
}

// Cache non-periodic Wiener index so sweeping T0 doesn't recompute 120 CTFT samples every frame!
let _wienerNPCacheKey = "";
let _wienerNPCacheVal = { sfm: 0.7, periodicityPct: 30.0 };

function getWienerNPCached(A, tau, shape, wc, K, d1, d2, d3, t0) {
    const key = `${A}|${tau}|${shape}|${wc}|${K}|${d1}|${d2}|${d3}|${t0}`;
    if (key === _wienerNPCacheKey) return _wienerNPCacheVal;
    const binsNP = [];
    for (let i = 0; i < 120; i++) {
        const w = (i / 120) * 20.0;
        const npRes = calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0);
        binsNP.push(npRes.mag * npRes.mag);
    }
    _wienerNPCacheKey = key;
    _wienerNPCacheVal = computeSpectralFlatness(binsNP);
    return _wienerNPCacheVal;
}

let activeAnim = null;

// =========================================================================
// MAIN 3D SCENE BUILDER (MODES 1–6 — ULTRA-SMOOTH PARTIAL UPDATES!)
// =========================================================================
function updatePlot() {
    const pal = getActivePalette();
    const mode = document.getElementById('viewMode').value;
    const p = readParams();
    const shape = p.shape;
    const A = p.A, T0 = p.T0, N = p.N, K = p.K;
    const d1 = p.d1, d2 = p.d2, d3 = p.d3, t0 = p.t0, wc = p.wc;
    let tau = p.tau;

    const kInspect = parseInt(document.getElementById('k_inspect_slider').value);
    let wMin = p.wMin, wMax = p.wMax;
    if (wMin >= wMax - 0.5) {
        wMax = Math.min(20.0, wMin + 1.0);
        document.getElementById('wmax_slider').value = wMax;
    }

    document.getElementById('gap1_group').style.display = (K >= 2) ? 'block' : 'none';
    document.getElementById('gap2_group').style.display = (K >= 3) ? 'block' : 'none';
    document.getElementById('gap3_group').style.display = (K >= 4) ? 'block' : 'none';
    document.getElementById('carrier_group').style.display =
        (shape === 'cosine' || shape === 'damped') ? 'block' : 'none';

    if (tau >= T0 - 0.2) {
        tau = +(T0 - 0.2).toFixed(1);
        document.getElementById('tau_slider').value = tau;
    }

    const showNeonGlow = document.getElementById('showNeonGlow').checked;
    const showTwinkle = document.getElementById('showTwinkle').checked;
    const showGapLabels = document.getElementById('showGapLabels').checked;
    const showContPulse = document.getElementById('showContPulse').checked;
    const showIdealPeriodic = document.getElementById('showIdealPeriodic').checked;
    const showFourierSum = document.getElementById('showFourierSum').checked;
    const showSineWaves = document.getElementById('showSineWaves').checked;
    const showContSpectrum = document.getElementById('showContSpectrum').checked;
    const showDiscreteStems = document.getElementById('showDiscreteStems').checked;
    const showSingleEnv = document.getElementById('showSingleEnv').checked;
    const showBandHighlight = document.getElementById('showBandHighlight').checked;

    const w0 = (2 * Math.PI) / T0;
    const centers = getNonPeriodicCenters(K, d1, d2, d3);
    const info = getWaveformDetails(A, tau, shape, K, wc);
    const totalPower = info.singleEnergy / T0;
    const totalNPEnergy = computeNonPeriodicTotalEnergyCached(A, tau, shape, wc, K, d1, d2, d3, t0);
    const metrics = computePeriodicMetrics(A, T0, tau, N, shape, wc, totalPower);
    const bandStats = computeFrequencyBandComparisonFast(
        A, T0, tau, shape, wc, K, d1, d2, d3, wMin, wMax, totalPower, totalNPEnergy
    );

    // Fast Wiener Periodicity Index
    const binsPer = [];
    for (let i = 0; i < 96; i++) {
        const w = (i / 96) * 20.0;
        const nearestK = Math.round(w / w0);
        if (Math.abs(w - nearestK * w0) < 0.09) {
            const ck = calculateSinglePulseCTFT(nearestK * w0, A, tau, shape, wc) / T0;
            binsPer.push(ck * ck);
        } else {
            binsPer.push(1e-7);
        }
    }
    const wienerPer = computeSpectralFlatness(binsPer);
    const wienerNP = getWienerNPCached(A, tau, shape, wc, K, d1, d2, d3, t0);

    // Update UI Readouts
    document.getElementById('formula_display').innerText = info.formula;
    document.getElementById('A_val').innerText = A.toFixed(1);
    document.getElementById('T0_val').innerText = T0.toFixed(2) + " s";
    document.getElementById('tau_val').innerText = tau.toFixed(1) + " s";
    document.getElementById('N_val').innerText = N;
    document.getElementById('K_val').innerText = (K === 1) ? "1 Pulse" : `${K} Pulses`;
    document.getElementById('d1_val').innerText = d1.toFixed(1) + " s";
    document.getElementById('d2_val').innerText = d2.toFixed(1) + " s";
    document.getElementById('d3_val').innerText = d3.toFixed(2) + " s";
    document.getElementById('wmin_val').innerText = wMin.toFixed(1) + " rad/s";
    document.getElementById('wmax_val').innerText = wMax.toFixed(1) + " rad/s";
    document.getElementById('k_inspect_val').innerText = (kInspect < 0) ? "All" : ("k = ±" + kInspect);
    document.getElementById('t0_val').innerText = t0.toFixed(2) + " s";
    document.getElementById('wc_val').innerText = wc.toFixed(1) + " rad/s";

    document.getElementById('out_per_idx').innerText = `${wienerPer.periodicityPct.toFixed(1)} % (Discrete)`;
    document.getElementById('out_np_idx').innerText = `${wienerNP.periodicityPct.toFixed(1)} % (Continuous)`;
    document.getElementById('out_sfm').innerText = wienerNP.sfm.toFixed(3);

    const gapHint = document.getElementById('gap_status_hint');
    if (K === 1) {
        gapHint.innerText = "Center: 0.0s (Single isolated non-periodic pulse)";
    } else if (K === 2) {
        gapHint.innerText = `Centers: ${centers.map(c => c.toFixed(1) + 's').join(', ')} (Gap d1 = ${d1.toFixed(1)}s)`;
    } else if (K === 3) {
        const diffFlag = (Math.abs(d1 - d2) > 0.05) ? "d1 ≠ d2 → Clearly Non-Periodic" : "Equal finite burst";
        gapHint.innerText = `Gaps: ${d1.toFixed(1)}s, ${d2.toFixed(1)}s (${diffFlag})`;
    } else {
        const allDiff = (Math.abs(d1 - d2) > 0.05) || (Math.abs(d2 - d3) > 0.05);
        gapHint.innerText = `Gaps: ${d1.toFixed(1)}s, ${d2.toFixed(1)}s, ${d3.toFixed(1)}s (${allDiff ? 'Unequal → Clearly Non-Periodic' : 'Finite Burst'})`;
    }

    document.getElementById('out_band_range').innerText = `${wMin.toFixed(1)}, ${wMax.toFixed(1)}`;
    document.getElementById('out_band_harm').innerText = `${bandStats.harmCount} discrete line${bandStats.harmCount === 1 ? '' : 's'}`;
    document.getElementById('out_band_p').innerText = `${bandStats.periodicBandPower.toFixed(3)} W (${bandStats.pPct.toFixed(1)}%)`;
    document.getElementById('out_band_e').innerText = `${bandStats.npBandEnergy.toFixed(3)} J (${bandStats.ePct.toFixed(1)}%)`;
    document.getElementById('out_band_peak').innerText = bandStats.npPeakInBand.toFixed(3);

    document.getElementById('out_w0').innerText = w0.toFixed(2) + " rad/s";
    document.getElementById('out_bw').innerText = info.bw.toFixed(2) + " rad/s";
    document.getElementById('out_energy').innerText = totalNPEnergy.toFixed(2) + " J";
    document.getElementById('out_power').innerText = totalPower.toFixed(3) + " W";
    document.getElementById('out_parseval').innerText = metrics.pct.toFixed(1) + " %";
    document.getElementById('parseval_bar').style.width = metrics.pct.toFixed(0) + "%";

    updateLegend(mode, K, wMin, wMax, pal);

    const banner = document.getElementById('harmonicBanner');
    if (kInspect >= 0 && (mode === 'standard' || mode === 'energy' || mode === 'freq_band')) {
        const wk_ins = kInspect * w0;
        const P_ins = calculateSinglePulseCTFT(wk_ins, A, tau, shape, wc);
        const np_ins = calculateNonPeriodicCTFT(wk_ins, A, tau, shape, wc, K, d1, d2, d3, t0);
        banner.style.display = 'block';
        document.getElementById('harmonicBannerText').innerText =
            `Harmonic k = ${kInspect} (ω = ${wk_ins.toFixed(2)} rad/s)  |  Periodic T0·|c_${kInspect}| = ${Math.abs(P_ins).toFixed(3)}  |  Non-Periodic |X_np| = ${np_ins.mag.toFixed(3)}`;
    } else {
        banner.style.display = 'none';
    }

    // Only rebuild DOM table if the table modal is actually visible!
    const tableModal = document.getElementById('tableModal');
    if (tableModal && tableModal.style.display !== 'none') {
        updateHarmonicsTable(A, T0, tau, N, t0, shape, wc, K, d1, d2, d3, wMin, wMax);
    }

    const timeLimit = 6.5;
    const freqLimit = 22.0;
    const scaleX = 12.0 / timeLimit;
    const scaleZ = 12.0 / freqLimit;
    const scaleY = 3.2;

    const refFreq = (shape === 'cosine' || shape === 'damped') ? wc : 0;
    const peakSingle = Math.max(0.2, Math.abs(calculateSinglePulseCTFT(refFreq, A, tau, shape, wc)));
    const peakNP = peakSingle * K;
    const freqScaleY = 5.6 / peakNP;
    const isSharpShape = (shape === 'rect' || shape === 'cosine');
    const isSweeping = (activeAnim !== null);

    // Clear periodic/dynamic group with full GPU disposal
    disposeGroup(plotGroup);
    disposeGroup(dynamicGroup);
    dynamicTwinkles = [];

    // =========================================================================
    // MODE 1: STANDARD 3D TIME-FREQUENCY DECOMPOSITION
    // Uses split staticGroup (Non-Periodic + Axes) so Sweep T0 → ∞ is 60 FPS!
    // =========================================================================
    if (mode === 'standard') {
        setTelemetryHUD(
            activeAnim === 'T0' ? "SWEEPING T0 → ∞ (CTFS → CTFT)" : "CTFS vs. CTFT DECOMPOSITION",
            "hud-cyan",
            `T0 = ${T0.toFixed(2)}s (ω0 = ${w0.toFixed(2)} rad/s) · Periodicity: ${wienerPer.periodicityPct.toFixed(0)}% vs ${wienerNP.periodicityPct.toFixed(0)}%`
        );

        const zTimeWall = 12.0;
        const xFreqWall = -12.0;

        // Rebuild staticGroup ONLY when non-periodic / visual settings change (NOT when T0 or N sweeps!)
        const staticSig = `std|${pal.name}|${isLightMode}|${shape}|${A}|${tau}|${wc}|${K}|${d1}|${d2}|${d3}|${t0}|${showNeonGlow}|${showTwinkle}|${showGapLabels}|${showContPulse}|${showContSpectrum}|${showSingleEnv}|${showBandHighlight}|${wMin}|${wMax}`;
        if (staticSig !== lastStaticSig) {
            disposeGroup(staticGroup);
            staticTwinkles = [];
            lastStaticSig = staticSig;

            addAmplitudeAxisAndWallGrid(xFreqWall, -12.0, 12.0, 5.6, staticGroup);
            addAxisTicks(true, zTimeWall, timeLimit, scaleX, pal.cyanColor, staticGroup);
            addAxisTicks(false, xFreqWall, freqLimit, scaleZ, pal.envColor, staticGroup);
            addGlowingPillLabel("← Frequency Domain ω (rad/s)", xFreqWall - 0.85, -1.25, 0, pal.envCSS, 1.44, staticGroup);
            addGlowingPillLabel("Time Domain (s) →", 0, -1.25, zTimeWall + 1.25, pal.cyanCSS, 1.32, staticGroup);

            if (showBandHighlight) {
                staticGroup.add(createCleanBandMarker(xFreqWall, 1.6, wMin * scaleZ, wMax * scaleZ, 5.6, pal.highlight));
            }

            if (showContPulse) {
                const npEdges = [];
                centers.forEach(c => { npEdges.push(t0 + c - tau / 2, t0 + c + tau / 2); });
                const tArr = buildTimeSamples(timeLimit, 280, isSharpShape ? npEdges : []);
                const pts = tArr.map(t => {
                    const val = evaluateNonPeriodicSignal(t, t0, A, tau, shape, wc, K, d1, d2, d3);
                    return new THREE.Vector3(t * scaleX, val * scaleY, zTimeWall + 0.65);
                });
                addNeonTube(pts, 0.088, pal.goldColor, {
                    coreColorHex: pal.goldCore, haloColorHex: pal.goldHalo, heroGlow: true, sharpEdges: isSharpShape, targetGrp: staticGroup
                });
                staticGroup.add(create3DRibbon(pts, pal.goldColor, 0.22));

                centers.forEach((cVal, idx) => {
                    const cx = cVal + t0;
                    if (Math.abs(cx) <= timeLimit - 0.3) {
                        const yPeak = evaluateNonPeriodicSignal(cx, t0, A, tau, shape, wc, K, d1, d2, d3) * scaleY;
                        addGlowNode(cx * scaleX, yPeak + 0.04, zTimeWall + 0.65, pal.goldColor, 0.68, idx * 1.5, 2.7, staticGroup);
                    }
                });
                addUnequalGapBrackets(centers, t0, scaleX, zTimeWall + 0.65, A * scaleY, pal.goldColor, pal.goldCSS, staticGroup);
            }

            if (showContSpectrum) {
                const envPts = [];
                for (let i = 0; i <= 380; i++) {
                    const w = -freqLimit + (2 * freqLimit * i) / 380;
                    const npRes = calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0);
                    envPts.push(new THREE.Vector3(xFreqWall - 0.14, npRes.mag * freqScaleY, w * scaleZ));
                }
                addNeonTube(envPts, 0.090, pal.envColor, {
                    coreColorHex: pal.envCore, haloColorHex: pal.envHalo, heroGlow: true, targetGrp: staticGroup
                });
                staticGroup.add(create3DRibbon(envPts, pal.envColor, 0.18));

                for (let i = 2; i < envPts.length - 2; i += 2) {
                    if (envPts[i].y > envPts[i - 1].y && envPts[i].y >= envPts[i + 1].y && envPts[i].y > 0.85) {
                        addGlowNode(envPts[i].x, envPts[i].y + 0.02, envPts[i].z, pal.envColor, 0.74, i * 0.35, 2.7, staticGroup);
                    }
                }
            }

            if (showSingleEnv && K > 1) {
                const singlePts = [];
                for (let i = 0; i <= 220; i++) {
                    const w = -freqLimit + (2 * freqLimit * i) / 220;
                    const pMag = Math.abs(calculateSinglePulseCTFT(w, A, tau, shape, wc));
                    singlePts.push(new THREE.Vector3(xFreqWall + 0.22, pMag * freqScaleY, w * scaleZ));
                }
                addNeonTube(singlePts, 0.042, pal.singleEnv, {
                    coreColorHex: pal.goldCore, haloColorHex: pal.goldHalo, opacity: 0.74, heroGlow: false, targetGrp: staticGroup
                });
            }
        }

        // --- Dynamic Periodic Elements (rebuilt super fast on T0 or N change) ---
        if (showIdealPeriodic) {
            const perEdges = [];
            for (let m = -4; m <= 4; m++) perEdges.push(t0 + m * T0 - tau / 2, t0 + m * T0 + tau / 2);
            const tArr = buildTimeSamples(timeLimit, isSweeping ? 180 : 280, isSharpShape ? perEdges : []);
            const pts = tArr.map(t => {
                let val = 0.0;
                for (let m = -4; m <= 4; m++) val += evaluateSinglePulse(t - t0 - m * T0, A, tau, shape, wc);
                return new THREE.Vector3(t * scaleX, val * scaleY, zTimeWall - 0.65);
            });
            addNeonTube(pts, 0.070, pal.cyanColor, {
                coreColorHex: pal.cyanCore, haloColorHex: pal.cyanHalo, heroGlow: true, sharpEdges: isSharpShape, fastMode: isSweeping
            });
            plotGroup.add(create3DRibbon(pts, pal.cyanColor, 0.14));
        }

        if (showFourierSum) {
            const steps = isSweeping ? 200 : 320;
            const pts = [];
            const c0 = calculateSinglePulseCTFT(0, A, tau, shape, wc) / T0;
            for (let i = 0; i <= steps; i++) {
                const t = -timeLimit + (2 * timeLimit * i) / steps;
                let sum = c0;
                for (let k = 1; k <= N; k++) {
                    const wk = k * w0;
                    const ck = calculateSinglePulseCTFT(wk, A, tau, shape, wc) / T0;
                    sum += 2 * ck * Math.cos(wk * (t - t0));
                }
                pts.push(new THREE.Vector3(t * scaleX, sum * scaleY, zTimeWall));
            }
            addNeonTube(pts, 0.062, pal.envColor, {
                coreColorHex: pal.envCore, haloColorHex: pal.envHalo, opacity: 0.90, heroGlow: false, fastMode: isSweeping
            });
        }

        if (showSineWaves) {
            const maxK = Math.min(N, Math.floor(freqLimit / w0));
            const maxCk = Math.max(0.05, peakSingle / T0);
            const wavePtsCount = isSweeping ? 64 : 110;

            for (let k = -maxK; k <= maxK; k++) {
                const wk = k * w0;
                const zPos = wk * scaleZ;
                const ck = calculateSinglePulseCTFT(wk, A, tau, shape, wc) / T0;
                const relAmp = Math.abs(ck) / maxCk;
                const wavePts = [];

                for (let i = 0; i <= wavePtsCount; i++) {
                    const t = -timeLimit + (2 * timeLimit * i) / wavePtsCount;
                    const yVal = (k === 0) ? ck : ck * Math.cos(wk * (t - t0));
                    wavePts.push(new THREE.Vector3(t * scaleX, yVal * scaleY * 1.55, zPos));
                }

                const isHighlighted = (kInspect >= 0 && Math.abs(k) === kInspect);
                const isDimmed = (kInspect >= 0 && Math.abs(k) !== kInspect);
                const freqNorm = (maxK > 0) ? (Math.abs(k) / maxK) : 0;
                const harmonicHex = (k === 0) ? pal.goldColor : sampleColorStops(pal.harmStops, freqNorm).getHex();
                const waveColor = isHighlighted ? pal.highlight : harmonicHex;
                const tubeRad = isHighlighted ? 0.088 : (0.042 + 0.025 * relAmp);
                const tubeOp = isDimmed ? 0.16 : (0.55 + 0.43 * relAmp);

                addNeonTube(wavePts, tubeRad, waveColor, {
                    coreColorHex: (k === 0) ? pal.goldCore : pal.cyanCore,
                    haloColorHex: waveColor,
                    opacity: tubeOp,
                    segMultiplier: 0.85,
                    heroGlow: isHighlighted,
                    fastMode: isSweeping || !isHighlighted
                });
                if (!isSweeping && (isHighlighted || relAmp > 0.30)) {
                    plotGroup.add(create3DRibbon(wavePts, waveColor, isHighlighted ? 0.26 : (isDimmed ? 0.02 : 0.09)));
                }
            }
        }

        // InstancedMesh Pillars — renders even 120+ pillars at T0 = 16s in 4 draw calls!
        if (showDiscreteStems) {
            const maxHarm = Math.floor(freqLimit / w0);
            const pillars = [];
            for (let k = -maxHarm; k <= maxHarm; k++) {
                const wk = k * w0;
                const pMag = Math.abs(calculateSinglePulseCTFT(wk, A, tau, shape, wc));
                const h = pMag * freqScaleY;
                const isHighlighted = (kInspect >= 0 && Math.abs(k) === kInspect);
                const inBand = showBandHighlight && (wk >= wMin && wk <= wMax);
                // Slightly slim pillars automatically when packed densely at high T0 so they never mush together!
                const densityScale = Math.min(1.0, 26.0 / Math.max(26.0, maxHarm * 2));
                const stemRad = (isHighlighted ? 0.135 : (inBand ? 0.105 : 0.088)) * densityScale;
                pillars.push({
                    x: xFreqWall + 0.22,
                    z: wk * scaleZ,
                    h,
                    rad: Math.max(0.036, stemRad),
                    shaftCol: isHighlighted ? pal.highlight : pal.cyanColor,
                    coreCol: pal.cyanCore,
                    op: 1.0,
                    kSeed: k
                });
            }
            renderPillarBatch(pillars, plotGroup, !isSweeping);
        }
    }

    // =========================================================================
    // MODE 2: FREQUENCY-BAND COMPARATOR [w_min, w_max]
    // =========================================================================
    else if (mode === 'freq_band') {
        if (lastStaticSig !== "") { disposeGroup(staticGroup); staticTwinkles = []; lastStaticSig = ""; }

        setTelemetryHUD(
            "BAND COMPARATOR",
            "hud-gold",
            `Band [${wMin.toFixed(1)}, ${wMax.toFixed(1)}] rad/s: ${bandStats.harmCount} Periodic Lines vs. Continuous Non-Periodic Energy`
        );

        const zTimeFront = 11.4;
        const perEdges = [], npEdges = [];
        for (let m = -4; m <= 4; m++) perEdges.push(t0 + m * T0 - tau / 2, t0 + m * T0 + tau / 2);
        centers.forEach(c => npEdges.push(t0 + c - tau / 2, t0 + c + tau / 2));

        const tPerArr = buildTimeSamples(timeLimit, 240, isSharpShape ? perEdges : []);
        const tNPArr = buildTimeSamples(timeLimit, 240, isSharpShape ? npEdges : []);

        const ptsPer = tPerArr.map(t => {
            let vPer = 0.0;
            for (let m = -4; m <= 4; m++) vPer += evaluateSinglePulse(t - t0 - m * T0, A, tau, shape, wc);
            return new THREE.Vector3(t * scaleX, vPer * 2.5, zTimeFront - 0.58);
        });
        const ptsNP = tNPArr.map(t => {
            const vNP = evaluateNonPeriodicSignal(t, t0, A, tau, shape, wc, K, d1, d2, d3);
            return new THREE.Vector3(t * scaleX, vNP * 2.5, zTimeFront + 0.58);
        });

        addNeonTube(ptsPer, 0.072, pal.cyanColor, { coreColorHex: pal.cyanCore, haloColorHex: pal.cyanHalo, heroGlow: true, sharpEdges: isSharpShape, fastMode: isSweeping });
        plotGroup.add(create3DRibbon(ptsPer, pal.cyanColor, 0.14));

        addNeonTube(ptsNP, 0.090, pal.goldColor, { coreColorHex: pal.goldCore, haloColorHex: pal.goldHalo, heroGlow: true, sharpEdges: isSharpShape, fastMode: isSweeping });
        plotGroup.add(create3DRibbon(ptsNP, pal.goldColor, 0.22));

        addUnequalGapBrackets(centers, t0, scaleX, zTimeFront + 0.58, A * 2.5, pal.goldColor, pal.goldCSS);
        addGlowingPillLabel(`Time Domain: Periodic (T0=${T0.toFixed(1)}s) vs. ${K} Unequal-Gap Pulses`, 0, -1.15, zTimeFront + 1.35, pal.cyanCSS, 1.24);

        const zMap = (w) => -1.3 + (w / freqLimit) * 9.2;
        const xPerPlane = -5.8;
        const xNPPlane = 5.8;

        if (showBandHighlight) {
            plotGroup.add(createCleanBandMarker(0.0, 14.8, zMap(wMin), zMap(wMax), 5.6, pal.highlight));
            addGlowingPillLabel(`Target Band: [${wMin.toFixed(1)}, ${wMax.toFixed(1)}] rad/s`, 0.0, 7.6, 0.5 * (zMap(wMin) + zMap(wMax)), pal.goldCSS, 1.22);
        }

        const singleScale = 5.2 / peakSingle;
        const maxHarm = Math.floor(freqLimit / w0);
        const densityScale = Math.min(1.0, 26.0 / Math.max(26.0, maxHarm * 2));
        const pillars = [];
        for (let k = -maxHarm; k <= maxHarm; k++) {
            const wk = k * w0;
            const pMag = Math.abs(calculateSinglePulseCTFT(wk, A, tau, shape, wc));
            const inBand = !showBandHighlight || (wk >= wMin - 1e-6 && wk <= wMax + 1e-6);
            pillars.push({
                x: xPerPlane,
                z: zMap(wk),
                h: pMag * singleScale,
                rad: Math.max(0.036, (inBand ? 0.122 : 0.068) * densityScale),
                shaftCol: inBand ? pal.cyanColor : 0x263854,
                coreCol: pal.cyanCore,
                op: inBand ? 1.0 : 0.35,
                kSeed: k
            });
        }
        renderPillarBatch(pillars, plotGroup, !isSweeping);

        const perEnvPts = [];
        for (let i = 0; i <= 180; i++) {
            const w = -freqLimit + (2 * freqLimit * i) / 180;
            perEnvPts.push(new THREE.Vector3(xPerPlane, Math.abs(calculateSinglePulseCTFT(w, A, tau, shape, wc)) * singleScale, zMap(w)));
        }
        addNeonTube(perEnvPts, 0.036, pal.cyanColor, { opacity: 0.42, heroGlow: false, fastMode: true });
        addGlowingPillLabel(`Periodic: Discrete Lines (${bandStats.harmCount} in band)`, xPerPlane, 6.2, -5.2, pal.cyanCSS, 1.22);

        const npScale = 5.2 / peakNP;
        const npAllPts = [], npBandPts = [];
        for (let i = 0; i <= 360; i++) {
            const w = -freqLimit + (2 * freqLimit * i) / 360;
            const npRes = calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0);
            const pt = new THREE.Vector3(xNPPlane, npRes.mag * npScale, zMap(w));
            npAllPts.push(pt);
            if (w >= wMin && w <= wMax) npBandPts.push(pt);
        }

        addNeonTube(npAllPts, 0.056, pal.envColor, {
            coreColorHex: pal.envCore, haloColorHex: pal.envHalo,
            opacity: showBandHighlight ? 0.38 : 1.0, heroGlow: !showBandHighlight, fastMode: isSweeping
        });
        plotGroup.add(create3DRibbon(npAllPts, pal.envColor, showBandHighlight ? 0.08 : 0.22));

        if (showBandHighlight && npBandPts.length >= 2) {
            addNeonTube(npBandPts, 0.112, pal.envColor, { coreColorHex: pal.envCore, haloColorHex: pal.envHalo, heroGlow: true, fastMode: isSweeping });
            plotGroup.add(create3DRibbon(npBandPts, pal.envColor, 0.34));
        }
        addGlowingPillLabel(`Non-Periodic (${K} Pulses): Continuous CTFT`, xNPPlane, 6.2, 4.8, pal.envCSS, 1.22);
    }

    // =========================================================================
    // MODE 3: 3D PERIOD WATERFALL (T0 -> INFINITY — SILKY SMOOTH INSTANCED!)
    // =========================================================================
    else if (mode === 'waterfall') {
        if (lastStaticSig !== "") { disposeGroup(staticGroup); staticTwinkles = []; lastStaticSig = ""; }

        setTelemetryHUD("LIMIT T0 → ∞", "hud-cyan", `Active T0 = ${T0.toFixed(2)}s · As T0 → ∞, harmonic spacing ω0 = 2π/T0 → 0 and CTFS merges into CTFT`);

        const periods = [2.0, 3.5, 5.5, 9.0, T0];
        const sliceXPositions = [-9.2, -5.0, -0.8, 3.4, 7.6];
        const sliceColors = [0x00d9ff, 0x38bdf8, 0x00f5d4, 0xffbe0b, 0x00e5ff];
        const sliceHexStr = ["#00d9ff", "#38bdf8", "#00f5d4", "#ffbe0b", "#00e5ff"];
        const wfScaleY = 5.4 / peakSingle;

        const allPillars = [];
        for (let s = 0; s < periods.length; s++) {
            const P_curr = periods[s];
            const xSlice = sliceXPositions[s];
            const w0_curr = (2 * Math.PI) / P_curr;

            const envPts = [];
            for (let i = 0; i <= 140; i++) {
                const w = -freqLimit + (2 * freqLimit * i) / 140;
                envPts.push(new THREE.Vector3(xSlice, Math.abs(calculateSinglePulseCTFT(w, A, tau, shape, wc)) * wfScaleY, w * scaleZ));
            }
            addNeonTube(envPts, 0.036, pal.envColor, { opacity: 0.45, heroGlow: false, fastMode: true });

            const maxH = Math.floor(freqLimit / w0_curr);
            const densityScale = Math.min(1.0, 26.0 / Math.max(26.0, maxH * 2));
            for (let k = -maxH; k <= maxH; k++) {
                const wk = k * w0_curr;
                allPillars.push({
                    x: xSlice,
                    z: wk * scaleZ,
                    h: Math.abs(calculateSinglePulseCTFT(wk, A, tau, shape, wc)) * wfScaleY,
                    rad: Math.max(0.034, 0.074 * densityScale),
                    shaftCol: sliceColors[s],
                    coreCol: pal.cyanCore,
                    op: 1.0,
                    kSeed: k + s * 7
                });
            }

            const lbl = (s === 4) ? `Active T0 = ${P_curr.toFixed(1)} s` : `T0 = ${P_curr.toFixed(1)} s`;
            addGlowingPillLabel(lbl, xSlice, -0.95, 12.2, sliceHexStr[s], 1.15);
        }
        renderPillarBatch(allPillars, plotGroup, false);

        const infPts = [];
        for (let i = 0; i <= 320; i++) {
            const w = -freqLimit + (2 * freqLimit * i) / 320;
            infPts.push(new THREE.Vector3(11.4, Math.abs(calculateSinglePulseCTFT(w, A, tau, shape, wc)) * wfScaleY, w * scaleZ));
        }
        addNeonTube(infPts, 0.100, pal.envColor, { coreColorHex: pal.envCore, haloColorHex: pal.envHalo, heroGlow: true });
        plotGroup.add(create3DRibbon(infPts, pal.envColor, 0.28));
        addGlowNode(11.4, 5.45, 0, pal.envColor, 0.80, 0.5, 2.7);
        addGlowingPillLabel("Non-Periodic Limit: T0 → ∞ (Continuous CTFT)", 11.4, 6.4, 0, pal.envCSS, 1.32);
    }

    // =========================================================================
    // MODE 4: 3D COMPLEX PHASE HELIX
    // =========================================================================
    else if (mode === 'phasor') {
        if (lastStaticSig !== "") { disposeGroup(staticGroup); staticTwinkles = []; lastStaticSig = ""; }

        setTelemetryHUD("COMPLEX PHASE HELIX", "hud-gold", `Time shift t0 = ${t0.toFixed(2)}s twists phase e^(-jωt0) while |X(jω)| remains invariant`);

        const helixPts = [], realShadowPts = [], imagShadowPts = [], envMagPts = [];
        const helixScale = 4.2 / peakNP;
        for (let i = 0; i <= 360; i++) {
            const w = -freqLimit + (2 * freqLimit * i) / 360;
            const zPos = w * scaleZ;
            const res = calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0);
            const reVal = res.re * helixScale, imVal = res.im * helixScale, magVal = res.mag * helixScale;

            helixPts.push(new THREE.Vector3(imVal, reVal + 3.8, zPos));
            realShadowPts.push(new THREE.Vector3(-9.2, reVal + 3.8, zPos));
            imagShadowPts.push(new THREE.Vector3(imVal, 0.08, zPos));
            envMagPts.push(new THREE.Vector3(0, magVal + 3.8, zPos));
            if (i % 36 === 0 && magVal > 0.9) addGlowNode(imVal, reVal + 3.8, zPos, pal.envColor, 0.58, i * 0.2, 2.8);
        }

        addNeonTube(helixPts, 0.090, pal.envColor, { coreColorHex: pal.envCore, haloColorHex: pal.envHalo, heroGlow: true });
        addNeonTube(envMagPts, 0.052, pal.goldColor, { coreColorHex: pal.goldCore, haloColorHex: pal.goldHalo, opacity: 0.88, heroGlow: false });
        addNeonTube(realShadowPts, 0.048, pal.cyanColor, { opacity: 0.85, heroGlow: false, fastMode: true });
        addNeonTube(imagShadowPts, 0.048, 0xc084fc, { opacity: 0.85, heroGlow: false, fastMode: true });

        const maxHarm = Math.floor(freqLimit / w0);
        const spokeMat = new THREE.LineBasicMaterial({ color: pal.cyanColor, transparent: true, opacity: 0.85 });
        const spokeVerts = [];
        for (let k = -maxHarm; k <= maxHarm; k++) {
            const wk = k * w0, zPos = wk * scaleZ;
            const P_val = calculateSinglePulseCTFT(wk, A, tau, shape, wc);
            const phase = -wk * t0;
            spokeVerts.push(
                new THREE.Vector3(0, 3.8, zPos),
                new THREE.Vector3(P_val * Math.sin(phase) * helixScale, P_val * Math.cos(phase) * helixScale + 3.8, zPos)
            );
        }
        plotGroup.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(spokeVerts), spokeMat));

        addGlowingPillLabel(`3D Complex Spectrum X_np(jω) (${K} Pulses)`, 0, 8.8, 0, pal.goldCSS, 1.38);
        addGlowingPillLabel("Real Projection: Re{X_np(jω)}", -9.2, 7.4, 0, pal.cyanCSS, 1.20);
        addGlowingPillLabel("Imaginary Projection: Im{X_np(jω)}", 0, -0.95, 12.2, "#c084fc", 1.20);
    }

    // =========================================================================
    // MODE 5: ENERGY SPECTRAL DENSITY |X_np(jw)|^2 vs POWER SPECTRUM |ck|^2
    // =========================================================================
    else if (mode === 'energy') {
        if (lastStaticSig !== "") { disposeGroup(staticGroup); staticTwinkles = []; lastStaticSig = ""; }

        setTelemetryHUD("ENERGY vs. POWER", "hud-cyan", `Non-Periodic Energy E = ${totalNPEnergy.toFixed(2)} J vs. Periodic Avg Power P = ${totalPower.toFixed(3)} W`);

        const xPowerPlane = -5.0, xEnergyPlane = 5.0;
        const esdScaleY = 5.5 / Math.max(0.1, peakNP * peakNP);
        const powScaleY = 5.5 / Math.max(0.1, peakSingle * peakSingle);

        const esdPts = [];
        for (let i = 0; i <= 360; i++) {
            const w = -freqLimit + (2 * freqLimit * i) / 360;
            const npRes = calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0);
            esdPts.push(new THREE.Vector3(xEnergyPlane, (npRes.mag * npRes.mag) * esdScaleY, w * scaleZ));
        }
        addNeonTube(esdPts, 0.095, pal.envColor, { coreColorHex: pal.envCore, haloColorHex: pal.envHalo, heroGlow: true });
        plotGroup.add(create3DRibbon(esdPts, pal.envColor, 0.24));

        for (let i = 2; i < esdPts.length - 2; i += 2) {
            if (esdPts[i].y > esdPts[i - 1].y && esdPts[i].y >= esdPts[i + 1].y && esdPts[i].y > 0.9) {
                addGlowNode(esdPts[i].x, esdPts[i].y + 0.04, esdPts[i].z, pal.envColor, 0.72, i * 0.3, 2.7);
            }
        }
        addGlowingPillLabel(`Non-Periodic ESD |X_np(jω)|² (${K} Pulses)`, xEnergyPlane, 6.6, 0, pal.envCSS, 1.32);

        const maxHarm = Math.floor(freqLimit / w0);
        const densityScale = Math.min(1.0, 26.0 / Math.max(26.0, maxHarm * 2));
        const pillars = [];
        for (let k = -maxHarm; k <= maxHarm; k++) {
            const wk = k * w0;
            const P_val = calculateSinglePulseCTFT(wk, A, tau, shape, wc);
            const isHighlighted = (kInspect >= 0 && Math.abs(k) === kInspect);
            pillars.push({
                x: xPowerPlane,
                z: wk * scaleZ,
                h: (P_val * P_val) * powScaleY,
                rad: Math.max(0.038, (isHighlighted ? 0.145 : 0.105) * densityScale),
                shaftCol: isHighlighted ? pal.highlight : pal.cyanColor,
                coreCol: pal.cyanCore,
                op: 1.0,
                kSeed: k
            });
        }
        renderPillarBatch(pillars, plotGroup, !isSweeping);
        addGlowingPillLabel("Periodic Power Spectrum |ck|²", xPowerPlane, 6.6, 0, pal.cyanCSS, 1.32);
    }

    // =========================================================================
    // MODE 6: 🎙️ LIVE MIC 3D FFT & PERIODICITY CLASSIFIER
    // =========================================================================
    else if (mode === 'live_mic') {
        if (lastStaticSig !== "") { disposeGroup(staticGroup); staticTwinkles = []; lastStaticSig = ""; }

        addAmplitudeAxisAndWallGrid(-12.0, -12.0, 12.0, 5.6);
        addGlowingPillLabel("← Live 3D Frequency Spectrum (Real-Time FFT)", -12.8, -1.25, 0, pal.envCSS, 1.38);
        addGlowingPillLabel("Live Captured Audio Waveform x(t) →", 0, -1.25, 13.2, pal.goldCSS, 1.32);
        renderLiveMic3D(performance.now() * 0.001, pal);
        return;
    }

    draw2DScope(A, T0, tau, K, d1, d2, d3, t0, wc, shape, wMin, wMax, showBandHighlight, pal);
}

// =========================================================================
// LIVE ANIMATED RENDERER FOR MODE 6 (MIC FFT)
// =========================================================================
function renderLiveMic3D(tSec, pal) {
    disposeGroup(dynamicGroup);
    const frame = getLiveAudioFrame(tSec);
    const isPeriodicAudio = frame.periodicityPct >= 62.0;

    setTelemetryHUD(
        isPeriodicAudio ? "CLASS: PERIODIC (CTFS)" : "CLASS: NON-PERIODIC (CTFT)",
        isPeriodicAudio ? "hud-cyan" : "hud-red",
        `Wiener Periodicity Index: ${frame.periodicityPct.toFixed(1)}% · SFM: ${frame.sfm.toFixed(3)} · ${isMicActive ? 'LIVE MIC' : 'DEMO AUDIO'}`
    );
    document.getElementById('out_per_idx').innerText = `${frame.periodicityPct.toFixed(1)} % (Live)`;
    document.getElementById('out_np_idx').innerText = `${(100 - frame.periodicityPct).toFixed(1)} % (Broadband)`;
    document.getElementById('out_sfm').innerText = frame.sfm.toFixed(3);

    const tPts = [];
    for (let i = 0; i < frame.timePts.length; i++) {
        const x = -11.5 + (23.0 * i) / (frame.timePts.length - 1);
        tPts.push(new THREE.Vector3(x, frame.timePts[i] * 2.2 + 2.5, 11.8));
    }
    addNeonTube(tPts, 0.082, pal.goldColor, { coreColorHex: pal.goldCore, haloColorHex: pal.goldHalo, heroGlow: true, fastMode: true, targetGrp: dynamicGroup });

    const activeCol = isPeriodicAudio ? pal.cyanColor : pal.envColor;
    const activeCore = isPeriodicAudio ? pal.cyanCore : pal.envCore;
    const fPts = [];
    const pillars = [];
    const nF = frame.freqMags.length;

    for (let i = 0; i < nF; i++) {
        const z = -11.2 + (22.4 * i) / (nF - 1);
        const h = frame.freqMags[i] * 5.4;
        fPts.push(new THREE.Vector3(-12.0, h, z));
        if (i % 3 === 0 && h > 0.25) {
            pillars.push({ x: -11.7, z, h, rad: 0.092, shaftCol: activeCol, coreCol: activeCore, op: 1.0, kSeed: i });
        }
    }
    renderPillarBatch(pillars, dynamicGroup, false);
    addNeonTube(fPts, 0.085, activeCol, { coreColorHex: activeCore, haloColorHex: activeCol, heroGlow: true, fastMode: true, targetGrp: dynamicGroup });

    const canvas = document.getElementById('scopeCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height, midX = W / 2, baseY = H * 0.72;
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = isLightMode ? "#cbd5e1" : "#1e3050";
    ctx.beginPath(); ctx.moveTo(midX, 0); ctx.lineTo(midX, H); ctx.moveTo(0, baseY); ctx.lineTo(W, baseY); ctx.stroke();

    ctx.fillStyle = isLightMode ? "#334155" : "#cbd5e1";
    ctx.font = "10px Arial";
    ctx.fillText("Live Audio Time Wave x(t)", 6, 12);
    ctx.fillText(`Live FFT (${isPeriodicAudio ? 'PERIODIC' : 'TRANSIENT'})`, midX + 6, 12);

    ctx.strokeStyle = pal.goldCSS;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i < frame.timePts.length; i++) {
        const px = 6 + (i / (frame.timePts.length - 1)) * (midX - 12);
        const py = H * 0.50 - frame.timePts[i] * (H * 0.34);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();

    ctx.strokeStyle = isPeriodicAudio ? pal.cyanCSS : pal.envCSS;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    for (let i = 0; i < nF; i++) {
        const px = midX + 6 + (i / (nF - 1)) * (midX - 12);
        const py = baseY - frame.freqMags[i] * (H * 0.52);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
}

// --- Synchronized Glowing 2D Reference Scope (Modes 1–5) ---
function draw2DScope(A, T0, tau, K, d1, d2, d3, t0, wc, shape, wMin, wMax, showBandHighlight, pal) {
    const canvas = document.getElementById('scopeCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height, midX = W / 2, baseY = H * 0.72, wLim = 20.0;
    ctx.clearRect(0, 0, W, H);

    if (showBandHighlight) {
        const xStart = midX + 6 + ((Math.max(-wLim, wMin) + wLim) / (2 * wLim)) * (midX - 12);
        const xEnd   = midX + 6 + ((Math.min(wLim, wMax) + wLim) / (2 * wLim)) * (midX - 12);
        ctx.fillStyle = "rgba(255, 190, 11, 0.18)";
        ctx.fillRect(xStart, 18, Math.max(2, xEnd - xStart), baseY - 18);
    }

    ctx.strokeStyle = isLightMode ? "#cbd5e1" : "#1e3050";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(midX, 0); ctx.lineTo(midX, H); ctx.moveTo(0, baseY); ctx.lineTo(W, baseY); ctx.stroke();

    ctx.fillStyle = isLightMode ? "#334155" : "#cbd5e1";
    ctx.font = "10px Arial";
    ctx.fillText(`Time: Periodic [Cyan] vs ${K} Non-Per [Gold]`, 6, 12);
    ctx.fillText(`Freq: |X_np| [Red] vs T0|ck| [Cyan]`, midX + 6, 12);

    const tLim = 6.2;
    ctx.save();
    if (!isLightMode) { ctx.shadowBlur = 6; ctx.shadowColor = pal.cyanCSS; }
    ctx.strokeStyle = pal.cyanCSS;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let px = 6; px < midX - 6; px++) {
        const t = -tLim + (2 * tLim * (px - 6)) / (midX - 12);
        let v = 0;
        for (let m = -3; m <= 3; m++) v += evaluateSinglePulse(t - t0 - m * T0, A, tau, shape, wc);
        const py = baseY - (v / 2.1) * (H * 0.50);
        if (px === 6) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();

    if (!isLightMode) { ctx.shadowBlur = 8; ctx.shadowColor = pal.goldCSS; }
    ctx.strokeStyle = pal.goldCSS;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    for (let px = 6; px < midX - 6; px++) {
        const t = -tLim + (2 * tLim * (px - 6)) / (midX - 12);
        const v = evaluateNonPeriodicSignal(t, t0, A, tau, shape, wc, K, d1, d2, d3);
        const py = baseY - (v / 2.1) * (H * 0.50);
        if (px === 6) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();

    const refFreq = (shape === 'cosine' || shape === 'damped') ? wc : 0;
    const peakSingle = Math.max(0.2, Math.abs(calculateSinglePulseCTFT(refFreq, A, tau, shape, wc)));
    const peakNP = peakSingle * K;

    const grad = ctx.createLinearGradient(0, 20, 0, baseY);
    grad.addColorStop(0, pal.envCSS + "55");
    grad.addColorStop(1, pal.envCSS + "04");

    ctx.beginPath();
    ctx.moveTo(midX + 6, baseY);
    for (let px = midX + 6; px < W - 6; px++) {
        const w = -wLim + (2 * wLim * (px - midX - 6)) / (midX - 12);
        const res = calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0);
        const py = baseY - (res.mag / peakNP) * (H * 0.52);
        ctx.lineTo(px, py);
    }
    ctx.lineTo(W - 6, baseY);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.save();
    if (!isLightMode) { ctx.shadowBlur = 8; ctx.shadowColor = pal.envCSS; }
    ctx.strokeStyle = pal.envCSS;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    for (let px = midX + 6; px < W - 6; px++) {
        const w = -wLim + (2 * wLim * (px - midX - 6)) / (midX - 12);
        const res = calculateNonPeriodicCTFT(w, A, tau, shape, wc, K, d1, d2, d3, t0);
        const py = baseY - (res.mag / peakNP) * (H * 0.52);
        if (px === midX + 6) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();

    const w0 = (2 * Math.PI) / T0;
    const maxK = Math.floor(wLim / w0);
    ctx.lineWidth = 1.5;
    for (let k = -maxK; k <= maxK; k++) {
        const wk = k * w0;
        const px = midX + 6 + ((wk + wLim) / (2 * wLim)) * (midX - 12);
        const pMag = Math.abs(calculateSinglePulseCTFT(wk, A, tau, shape, wc));
        const py = baseY - (pMag / peakNP) * (H * 0.52);

        const inBand = showBandHighlight && (wk >= wMin && wk <= wMax);
        ctx.strokeStyle = inBand ? pal.goldCSS : pal.cyanCSS;
        ctx.fillStyle = "#ffffff";

        ctx.beginPath(); ctx.moveTo(px, baseY); ctx.lineTo(px, py); ctx.stroke();
        ctx.beginPath(); ctx.arc(px, py, inBand ? 2.5 : 1.9, 0, 2 * Math.PI); ctx.fill();
    }
}

// --- UI Actions, Modals, Theme Toggle & Smooth 60 FPS Animation Loop ---
function changeCamera(view) {
    if (view === '3d') {
        camera.position.set(-26.5, 6.8, 9.5);
        controls.target.set(-2.5, 2.4, 1.2);
    } else if (view === 'time') {
        camera.position.set(0, 3.2, 31);
        controls.target.set(0, 2.0, 2.0);
    } else if (view === 'freq') {
        camera.position.set(-31, 4.0, 0);
        controls.target.set(-2.0, 2.4, 0);
    } else if (view === 'top') {
        camera.position.set(0, 35, 0.01);
        controls.target.set(0, 0, 0);
    }
    controls.update();
}

function toggleTheme() {
    isLightMode = !isLightMode;
    document.body.classList.toggle('light-mode', isLightMode);
    document.getElementById('themeBtn').innerText = isLightMode ? "🌙 Dark" : "☀️ Light";

    const bgHex = isLightMode ? 0xeef2f7 : 0x02060f;
    scene.background = new THREE.Color(bgHex);
    scene.fog = isLightMode ? null : new THREE.FogExp2(0x02060f, 0.0075);

    scene.remove(gridHelper);
    gridHelper = new THREE.GridHelper(
        24, 24,
        isLightMode ? 0x94a3b8 : 0x243b63,
        isLightMode ? 0xcbd5e1 : 0x0f1c33
    );
    gridHelper.position.y = 0.0;
    scene.add(gridHelper);
    lastStaticSig = "";
    updatePlot();
}

function toggleTableModal() {
    const modal = document.getElementById('tableModal');
    document.getElementById('theoryModal').style.display = 'none';
    const opening = (modal.style.display === 'none');
    modal.style.display = opening ? 'flex' : 'none';
    if (opening) {
        const p = readParams();
        updateHarmonicsTable(p.A, p.T0, p.tau, p.N, p.t0, p.shape, p.wc, p.K, p.d1, p.d2, p.d3, p.wMin, p.wMax);
    }
}

function toggleTheoryModal() {
    const modal = document.getElementById('theoryModal');
    document.getElementById('tableModal').style.display = 'none';
    modal.style.display = (modal.style.display === 'none') ? 'flex' : 'none';
}

function toggleScope() {
    const show = document.getElementById('show2DScope').checked;
    document.getElementById('scopePanel').style.display = show ? 'block' : 'none';
}

function saveScreenshot() {
    renderer.render(scene, camera);
    const link = document.createElement('a');
    link.download = 'SpectraPulse_3D_Plot.png';
    link.href = renderer.domElement.toDataURL('image/png');
    link.click();
}

let lastAnimTimestamp = 0;
let lastNSweepTime = 0;
let lastDynamicFrame = 0;
let t0SweepVal = 4.0;
let d3SweepVal = 3.9;
let t0SweepDir = 1;
let d3SweepDir = 1;

function toggleAnimation(type) {
    const btns = ['T0', 'gap', 'N'];
    if (activeAnim === type) {
        activeAnim = null;
        // Restore full high-detail static frame cleanly when stopping sweep
        updatePlot();
    } else {
        activeAnim = type;
        t0SweepVal = parseFloat(document.getElementById('T0_slider').value);
        d3SweepVal = parseFloat(document.getElementById('d3_slider').value);
        t0SweepDir = 1;
        d3SweepDir = 1;
        if (type === 'gap') document.getElementById('K_slider').value = 4;
        lastAnimTimestamp = performance.now();
    }
    btns.forEach(b => {
        const el = document.getElementById('btn_anim_' + b);
        if (el) el.classList.toggle('active-btn', activeAnim === b);
    });
}

window.addEventListener('resize', () => {
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
});

function animate(timestamp) {
    requestAnimationFrame(animate);

    const tSec = timestamp * 0.001;
    const dt = lastAnimTimestamp ? Math.min(0.05, (timestamp - lastAnimTimestamp) * 0.001) : 0.016;
    lastAnimTimestamp = timestamp;

    const mode = document.getElementById('viewMode').value;
    const twinkleOn = document.getElementById('showTwinkle').checked;

    if (twinkleOn && !isLightMode) {
        const updateTwinkles = (arr) => {
            for (let i = 0; i < arr.length; i++) {
                const item = arr[i];
                const wave = 0.5 + 0.5 * Math.sin(tSec * item.speed + item.phase);
                const sharpTwinkle = wave * wave;
                const s = item.baseScale * (0.76 + 0.44 * sharpTwinkle);
                item.sprite.scale.set(s, s, 1);
                item.sprite.material.opacity = 0.55 + 0.45 * sharpTwinkle;
            }
        };
        updateTwinkles(staticTwinkles);
        updateTwinkles(dynamicTwinkles);
    }

    // Live 30fps dynamic rendering for Mode 6 (Live Mic)
    if (mode === 'live_mic' && timestamp - lastDynamicFrame > 36) {
        lastDynamicFrame = timestamp;
        renderLiveMic3D(tSec, getActivePalette());
    }

    // Silky-smooth delta-time 60 FPS sweeps (zero stutter, zero lag!)
    if (activeAnim) {
        if (activeAnim === 'T0') {
            // Smooth continuous ping-pong sweep from 2.0s up to 16.0s and back!
            t0SweepVal += t0SweepDir * 2.1 * dt;
            if (t0SweepVal >= 16.0) { t0SweepVal = 16.0; t0SweepDir = -1; }
            else if (t0SweepVal <= 2.0) { t0SweepVal = 2.0; t0SweepDir = 1; }
            document.getElementById('T0_slider').value = t0SweepVal.toFixed(2);
            updatePlot();
        } else if (activeAnim === 'gap') {
            d3SweepVal += d3SweepDir * 1.15 * dt;
            if (d3SweepVal >= 4.4) { d3SweepVal = 4.4; d3SweepDir = -1; }
            else if (d3SweepVal <= 1.2) { d3SweepVal = 1.2; d3SweepDir = 1; }
            document.getElementById('d3_slider').value = d3SweepVal.toFixed(2);
            updatePlot();
        } else if (activeAnim === 'N' && timestamp - lastNSweepTime > 120) {
            lastNSweepTime = timestamp;
            const sl = document.getElementById('N_slider');
            let v = parseInt(sl.value) + 1;
            if (v > 30) v = 1;
            sl.value = v;
            updatePlot();
        }
    }

    controls.update();
    renderer.render(scene, camera);
}

updatePlot();
requestAnimationFrame(animate);
