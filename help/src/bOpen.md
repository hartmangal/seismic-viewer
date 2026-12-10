---
id: bOpen
title: Open SEG-Y...
type: action
status: DRAFT (text from code, not yet walked in live app)
app_version: unversioned
keywords: [segy, open file, load]
controls: [bOpen,bReindex]
---
Purpose: open a SEG-Y file from your disk. It is read locally and never uploaded.
1. Click **Open SEG-Y...** (or drop the file on the page).
2. If the geometry looks wrong, change **Header bytes** and click **Re-read**.
Expected: the file info line shows traces, samples, sample rate and 2D/3D.
