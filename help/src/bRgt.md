---
id: bRgt
title: RGT
type: action
status: DRAFT: written from the code and its on-screen messages on 2026-12-09, not yet walked through in the live app
app_version: unversioned
keywords: []
controls: [bRgt]
---
Purpose: Compute relative geologic time (RGT) for the current section and draw its contours on the section.

Steps:
1. Open a section.
2. Click **RGT**.
3. Click **RGT** again to hide the overlay.

Expected result: Status: "RGT ready (GPU or CPU, iterations, ms, residual). Contours on." Contours follow the events and are not drawn through places where tracking is uncertain.

Common problems: It solves for the section on screen only. Change the section and press RGT again.
