---
id: wf-auto-track
title: Auto-track a horizon (section or 3D)
type: workflow
status: PARTLY VERIFIED live 2026-12-07 (Demo cube, + Horizon, Auto-track, Method list and gate default 70, seed adds picks, Undo removes them, Classical also runs). Result quality not judged: seed was not placed on a clear peak.
app_version: unversioned
keywords: [track a horizon, horizon, pick, tracker, autotrack, auto-track, follow, seed, fault, method, gated, sos, classical, correlation]
controls: [trk3dMethod,trkSos2,mTrack,mTrack3,trkMethod,trkGate,trkJump,trkMin,trkStrideXL,trkStepIL,snap]
---
Purpose: follow one peak or trough across a section, or across the whole cube.

Before you start: load a cube or the demo (**Demo cube**). **Auto-track 3D** needs a 3D cube.

1. Click **+ Horizon** so a horizon is selected.
2. Click **Auto-track** (one section) or **Auto-track 3D** (inline after inline, builds the horizon map).
3. Choose **Method**: **Gated + SOS (default)** smooths along the dip, follows the event while the waveform keeps matching and stops where it does not. **Classical** is the older follower.
4. Set **Stop at faults (min corr %)**. Tracking stops where waveform correlation falls below this value. Default 70. 0 means never stop.
5. Optional limits: **Max jump (samples/trace)**, **Min amplitude (% of clip)**, **Keep every Nth trace**, **3D: every Nth inline**. Tick **Snap picks to peak/trough** to snap.
6. For **Auto-track 3D** only: **3D method** is **Same as Method** (default) or **Fast (classical)**, the older and much faster follower whatever Method says. **3D smoothing** is **Every inline** (default, best quality) or **Every 2nd inline (faster)**, which follows the other inlines with the same gating but no smoothing, about twice as fast.
7. Click a seed point on a peak or trough in the section.
Expected: picks appear to both sides of the seed and stop at weak amplitude, a jump above the limit, or low correlation (for example at a fault).

Common problems:
- Tracking stops too early: lower **Stop at faults**, raise **Max jump**, or lower **Min amplitude**.
- It runs across a fault: raise **Stop at faults**.
- Use **Undo** (or Ctrl+Z) to remove a bad result; **Hold-out check** scores tracking against held-out lines.

After **Auto-track 3D**, the status line shows the time per section: "Per section: smoothing X ms, follower Y ms". Please send these two numbers from your own machine; they decide whether a faster build is worth it. Related controls: **Method**, **3D method**, **3D smoothing**, **Stop at faults**.
