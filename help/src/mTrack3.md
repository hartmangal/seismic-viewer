---
id: mTrack3
title: Auto-track 3D
type: action
status: DRAFT: written from the code and its on-screen messages on 2026-12-09, not yet walked through in the live app
app_version: unversioned
keywords: []
controls: [mTrack3]
---
Purpose: Follow the same event inline after inline and build the horizon map. Needs a 3D cube and an inline section.

Steps:
1. Select a horizon.
2. Show an inline section.
3. Click **Auto-track 3D**.
4. Click a seed on a clear event.

Expected result: Status shows progress by inline, then "Auto-track 3D done: N picks ... Per section: smoothing X ms, follower Y ms". Open **Map** or **3D** to see the surface.

Common problems: Gated + SOS is much slower than Classical. Use **3D method** = Fast (classical) for a quick draft, or **3D smoothing** = Every 2nd inline for about twice the speed.
