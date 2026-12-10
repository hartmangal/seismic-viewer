---
id: mTrack
title: Auto-track
type: action
status: DRAFT: written from the code and its on-screen messages on 2026-12-09, not yet walked through in the live app
app_version: unversioned
keywords: []
controls: [mTrack]
---
Purpose: Follow a peak or trough from a seed you click, across the current section, with the chosen Method.

Steps:
1. Click **+ Horizon** so a horizon is selected.
2. Click **Auto-track**.
3. Click a seed on a bright peak or a dark trough.

Expected result: Picks appear on both sides of the seed. Status: "Auto-track: N picks added (peak or trough)". With the default Method (Gated + SOS) it stops where the waveform stops matching (for example at a fault) and does not guess across it.

Common problems: No picks: click closer to a clear event. Stops early: lower **Stop at faults** or raise **Max jump**. **Undo** removes a bad result.
