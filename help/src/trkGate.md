---
id: trkGate
title: Stop at faults (min corr %)
type: action
status: DRAFT: written from the code and its on-screen messages on 2026-12-09, not yet walked through in the live app
app_version: unversioned
keywords: [Set how strict the tracker is before it stops.]
controls: [trkGate]
---
Purpose: Set the minimum waveform match, in percent, that the tracker needs to keep going.

Steps:
1. Find **Stop at faults**.
2. Type a value from 0 to 100. Default is 70.
3. Run Auto-track.

Expected result: A higher value stops sooner and leaves more blank; a lower value goes further. 0 means never stop.

Common problems: Blank areas are intended: the tracker does not bridge or cross faults blindly.
