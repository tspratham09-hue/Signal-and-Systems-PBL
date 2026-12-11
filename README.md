# SpectraPulse 3D — Periodic (CTFS) vs. Non-Periodic (CTFT) Visualizer

**Live Interactive Simulation:** [[https://tspratham09-hue.github.io/Testing-for-SS-PBL/](https://tspratham09-hue.github.io/Testing-for-SS-PBL/](https://tspratham09-hue.github.io/Signal-and-Systems-PBL/))

## Project Overview
This interactive 3D engineering tool investigates **how periodic and non-periodic continuous-time signals behave and vary in the frequency domain** using **Continuous-Time Fourier Series (CTFS)** and **Continuous-Time Fourier Transform (CTFT)** concepts.

* **Periodic Signals ($\tilde{x}(t) = \tilde{x}(t + T_0)$):** Repeat continuously at a uniform period $T_0$, concentrating all average power into **discrete harmonic lines** at $\omega = k\omega_0 = k\frac{2\pi}{T_0}$.
* **Multi-Pulse Non-Periodic Signals ($x_{\text{np}}(t)$):** Consist of $K = 3$ or $4$ finite waves separated by **unequal, irregular gaps ($d_1 \neq d_2 \neq d_3$)**. Their exact Continuous-Time Fourier Transform is:
  $$X_{\text{np}}(j\omega) = P(j\omega)\sum_{m=1}^{K} e^{-j\omega(\tau_m + t_0)}$$
  producing a **continuous rippled spectrum** that varies smoothly across every frequency.
* **Wiener Spectral Periodicity Index:** Quantifies periodicity live from spectral flatness ($\text{SFM}$).
* **Ultra-Smooth 60 FPS $T_0 \to \infty$ Convergence:** Uses GPU `InstancedMesh` pillar batching, cached label textures, and cleanly isolated static/dynamic scene groups so sweeping $T_0 \to \infty$ glides smoothly with zero lag.
* **High-DPI 2D Reference Oscilloscope:** Renders crisp graticules, numeric axis ticks, and synchronized time/frequency traces.

---

## Repository File Structure

| File Name | Description |
| :--- | :--- |
| `index.html` | Clean PBL layout, 6 interactive modes, 5-step guided viva card, and controls |
| `style.css` | Base layout, responsive grid, and obsidian/projector light-mode structure |
| `polish.css` | Lab-instrument visual polish (IBM Plex typography, phosphor-cyan sliders, refined cards) |
| `signals_math.js` | Exact CTFS/CTFT math engine, cached energy/band calculations, and Wiener SFM |
| `live_lab.js` | Live Web Audio microphone 3D FFT classifier (Mode 6) and CTFS/CTFT audio synth |
| `app_3d.js` | High-performance 60 FPS Three.js 3D renderer with `InstancedMesh` batching |
| `scope.js` | High-DPI 2D reference oscilloscope with graticule, numeric ticks, and Mode 6 safety |
