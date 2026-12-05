# Particle Storm

A 3D sphere of 3,000 glowing particles controlled with hand gestures
(Three.js + MediaPipe Hands, loaded from CDN).

## Run it

The webcam needs a secure origin, so serve the folder rather than double-clicking index.html.

Option A: VS Code Live Server
1. Install the "Live Server" extension (VS Code will suggest it).
2. Right-click index.html, then "Open with Live Server".

Option B: terminal (needs Node.js)
    npm start

Then allow camera access in the browser (Chrome or Edge work best).

## Files
- index.html  page markup, CDN script tags
- style.css   UI styling (top bar, legend, backgrounds)
- main.js     Three.js scene, particle physics, hand tracking, audio

## Gestures
- Move hand: rotate
- Pinch: charge up and shift colours
- Release: explode, then reform
- Two hands pinch/spread: scale
