---
id: trkHold
title: Hold-out check
type: action
status: DRAFT: written from the code and its on-screen messages on 2026-12-09, not yet walked through in the live app
app_version: unversioned
keywords: []
controls: [trkHold]
---
Purpose: Score the tracker against your own picks on other inlines. One inline seeds the tracker, the others are held out.

Steps:
1. Select a horizon with picks on at least two inlines.
2. Click **Hold-out check**.

Expected result: A line under the button reports lines compared, RMS, median and maximum error in ms, and the percent within 4 ms. It also says where the tracker gave no answer. Your picks are not changed. It needs a 3D cube and uses the chosen Method.

Common problems: "Pick on at least two inlines first" means too few picks. Your picks are the reference, not ground truth.
