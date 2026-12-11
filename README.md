# SpectraPulse 3D — Periodic (CTFS) vs. Non-Periodic (CTFT) Visualizer

[![Live Simulation](https://img.shields.io/badge/Live_Demo-Launch_SpectraPulse_3D-00d9ff?style=for-the-badge)](https://tspratham09-hue.github.io/Signal-and-Systems-PBL/)

**Live Interactive Simulation:** [https://tspratham09-hue.github.io/Signal-and-Systems-PBL/](https://tspratham09-hue.github.io/Signal-and-Systems-PBL/)

---

## Project Overview

**SpectraPulse 3D** is an interactive WebGL (Three.js) engineering simulator built for **Signals & Systems** to demonstrate how **periodic** and **non-periodic** continuous-time signals behave, differ, and converge in the time and frequency domains.

* **Periodic Signals** ($\tilde{x}(t) = \tilde{x}(t + T_0)$): Repeat forever at a uniform period $T_0$, concentrating finite average power into **discrete harmonic spectral lines** at $\omega = k\omega_0 = k\frac{2\pi}{T_0}$ (CTFS).
* **Multi-Pulse Non-Periodic Signals** ($x_{\text{np}}(t)$): Consist of $K = 1\text{–}4$ finite waves separated by **unequal, irregular gaps** ($d_1 \neq d_2 \neq d_3$), generating a **continuous rippled spectrum** across all frequencies (CTFT).

### Core Analytical Formulations

$$c_k = \frac{1}{T_0} P(j k\omega_0) \quad \Longrightarrow \quad T_0 c_k = \left. P(j\omega) \right|_{\omega = k\omega_0}$$

$$X_{\text{np}}(j\omega) = P(j\omega) \sum_{m=1}^{K} e^{-j\omega(\tau_m + t_0)}$$

$$\text{SFM} = \frac{\exp\left(\frac{1}{N}\sum \ln |X|^2\right)}{\frac{1}{N}\sum |X|^2}, \qquad \text{Periodicity Index} = (1 - \text{SFM}) \times 100\%$$

---

## Key Features

### 1. Six Interactive 3D Analysis Modes
| Mode | Name | What It Demonstrates |
| :--- | :--- | :--- |
| **Mode 1** | **3D Time-Frequency Decomposition** | Side-by-side 3D view of uniform periodic pulses vs. 1–4 unequal-gap non-periodic pulses, 3D harmonic waves, Fourier synthesis $\hat{x}_N(t)$, continuous CTFT envelope, and discrete CTFS pillars. |
| **Mode 2** | **Frequency-Band Comparator** | Isolates any user-defined band $[\omega_{\min}, \omega_{\max}]$ to compare discrete periodic harmonics and band power against continuous non-periodic band energy and peak magnitude. |
| **Mode 3** | **Period Convergence Waterfall** ($T_0 \to \infty$) | Displays parallel spectral slices across increasing periods $T_0$, proving visually how $\omega_0 = \frac{2\pi}{T_0} \to 0$ merges discrete CTFS lines into the continuous CTFT wall. |
| **Mode 4** | **3D Complex Phase Helix** | Plots complex $X_{\text{np}}(j\omega)$ in 3D alongside real/imaginary projections, illustrating linear phase twisting $e^{-j\omega t_0}$ under a time shift $t_0$ while magnitude stays invariant. |
| **Mode 5** | **Energy Density vs. Power Spectrum** | Contrasts finite-energy non-periodic Energy Spectral Density $|X_{\text{np}}(j\omega)|^2$ against finite-power periodic Power Spectrum $|c_k|^2$. |
| **Mode 6** | **Live Mic 3D FFT & Classifier** | Captures live room audio via the Web Audio API (plus instant Demo Tone, Clap, and Chord triggers) and classifies periodic vs. non-periodic signals in real time using Wiener Spectral Entropy. |

### 2. Seven Ideal Waveform Families
Includes exact analytical CTFT pairs with zero artificial smoothing or tail truncation:
* **Rectangular Pulse** (Sinc spectrum)
* **Triangular Pulse** ($\text{Sinc}^2$ spectrum)
* **Gaussian Pulse** (Bell-curve spectrum)
* **Modulated Cosine Burst (RF)** (with adjustable carrier frequency $\omega_c$)
* **Double-Sided Exponential** (Lorentzian spectrum)
* **Sinc Pulse** (Bandlimited rectangular spectrum)
* **Damped Cosine Wave** (Shifted Lorentzian spectrum)

### 3. Real-Time Engineering Metrics & Interactive Controls
* **Unequal-Gap Multi-Pulse Control:** Adjust pulse count ($K = 1\text{–}4$) and individual gaps ($d_1, d_2, d_3$) with live 3D dimension brackets on the time wall.
* **Quantitative Metrics:** Live **Wiener Spectral Flatness (SFM)**, **Periodicity Index (%)**, **Parseval's Theorem** $N$-harmonic power capture bar, exact non-periodic energy $E$ (via breakpoint-aware Simpson integration), periodic average power $P$, fundamental $\omega_0$, and main-lobe bandwidth.
* **Live 60 FPS Classroom Sweeps:** Smooth delta-time animations for **Sweep** ($T_0 \to \infty$), **Sweep Gap** ($d_3$), and **Sweep Harmonics** ($N$), plus a single-harmonic inspector ($k$).
* **Web Audio Signal Synthesizer:** Click **Hear CTFS** (synthesized musical pitch from Fourier harmonics) vs. **Hear CTFT** (percussive unequal-gap transient pulses).
* **High-DPI 2D Synchronized Oscilloscope:** Crisp device-pixel-ratio time and frequency graticule scope with one-click **Save PNG** screenshot export.
* **Presentation & Data Tools:** Built-in **5-Step Viva Presentation Guide**, **Theory Reference** modal, **Harmonics Comparison Table**, **CSV Data Export**, 4 camera presets (`3D`, `Time Wall`, `Freq Wall`, `Top`), 3 neon color themes, and a **Light/Dark Projector Toggle**.

---

## Performance Architecture

* **GPU `InstancedMesh` Batching:** Renders dozens of glowing cylindrical spectrum pillars and caps in minimal draw calls for lag-free $T_0 \to \infty$ sweeps.
* **Split Static & Dynamic Scene Layers:** Separates axes, labels, and non-periodic geometry from $T_0$-dependent periodic waves so sweeps skip redundant rebuilds.
* **Cached Textures & Memoized Integrals:** Reuses `CanvasTexture` sprites and caches non-periodic energy/band calculations while properly disposing dynamic WebGL buffers to prevent memory leaks.

---

## Repository File Structure

| File | Responsibility |
| :--- | :--- |
| `index.html` | Application shell, 6-mode selector, parameter controls, HUD, and 5-step viva guide |
| `style.css` | Base layout, responsive sidebar/viewport grid, and dark/light projector theme variables |
| `polish.css` | Lab-instrument styling (`IBM Plex` typography, custom phosphor-cyan sliders, refined cards) |
| `signals_math.js` | Exact CTFS/CTFT math engine, breakpoint-aware Simpson integration, Wiener SFM, and CSV export |
| `live_lab.js` | Web Audio API microphone FFT capture (Mode 6), demo triggers, and CTFS/CTFT audio synth |
| `app_3d.js` | 60 FPS Three.js 3D laser-neon renderer with `InstancedMesh` batching and camera presets |
| `scope.js` | High-DPI 2D synchronized reference oscilloscope with graticule and numeric ticks |
| `README.md` | Project documentation and mathematical reference |

---

## Running Locally

No build tools or dependencies are required—open `index.html` directly in any modern browser, or serve the folder locally:

```bash
python -m http.server 8000
```

Then visit `http://localhost:8000` (a local server or HTTPS via GitHub Pages is required for Mode 6 live microphone permissions).
