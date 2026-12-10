---
id: trkSos2
title: 3D smoothing
type: action
status: DRAFT: written from the code and its on-screen messages on 2026-12-09, not yet walked through in the live app
app_version: unversioned
keywords: [Choose how often the 3D run smooths the data.]
controls: [trkSos2]
---
Purpose: Trade speed against quality in Auto-track 3D with Gated + SOS.

Steps:
1. Find **3D smoothing**.
2. Choose **Every inline** (default, best quality) or **Every 2nd inline (faster)**.
3. Click **Auto-track 3D**.

Expected result: Every 2nd inline takes about half the time per inline in a test (1.13 s vs 2.1 s without a real GPU). The status line after the run shows the time per section for smoothing and the follower.

Common problems: The option has no effect with Fast (classical).
