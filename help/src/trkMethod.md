---
id: trkMethod
title: Method (tracker choice)
type: action
status: DRAFT: written from the code and its on-screen messages on 2026-12-09, not yet walked through in the live app
app_version: unversioned
keywords: [Choose how Auto-track follows an event.]
controls: [trkMethod]
---
Purpose: Pick the tracking method used by Auto-track and the hold-out check.

Steps:
1. Find **Method** next to the Auto-track buttons.
2. Choose **Gated + SOS** (default) or **Classical**.
3. Run Auto-track.

Expected result: Gated + SOS smooths along the dip first, then follows the event only while the waveform still matches, so it stops at faults instead of guessing. Classical follows the event more freely and covers more, but with larger errors on the F3 test block (about 1.99 samples vs 1.31). Neither is verified as accurate on your data; check at full zoom.

Common problems: Gated + SOS is slower in 3D. See **3D method** and **3D smoothing**.
