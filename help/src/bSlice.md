---
id: bSlice
title: Load time slice
type: action
status: DRAFT: written from the code and its on-screen messages on 2026-12-09, not yet walked through in the live app
app_version: unversioned
keywords: []
controls: [bSlice]
---
Purpose: Load a time slice of the cube at the time set by the slider.

Steps:
1. Open a 3D cube.
2. Move the time slider.
3. Click **Load time slice**.

Expected result: The slice loads; the Map and 3D views can use it. On cubes up to 1.2 GB it loads by itself when you release the slider.

Common problems: Very large cubes load a preview (every 2nd inline) for speed.
