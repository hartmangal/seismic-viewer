---
id: bMlRun
title: Run on current section
type: action
status: DRAFT: written from the code and its on-screen messages on 2026-12-09, not yet walked through in the live app
app_version: unversioned
keywords: []
controls: [bMlRun]
---
Purpose: Run the loaded model on the section you are looking at and show a fault probability overlay.

Steps:
1. Load a model.
2. Open a section.
3. Click **Run on current section**.

Expected result: Progress in percent, then "ML fault probability ready (GPU or CPU engine)". Adjust the threshold in the ML panel.

Common problems: "Load an ML model first." or "Open a section first." means one of those is missing. Use **Cancel** to stop.
