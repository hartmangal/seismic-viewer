---
id: trnList
title: Training lines
type: action
status: DRAFT: written from the code and its on-screen messages on 2026-12-09, not yet walked through in the live app
app_version: unversioned
keywords: []
controls: [trnList]
---
Purpose: List the lines (inlines and crosslines) that have 8 or more picks of the selected horizon, and choose which lines to hold out for scoring.

Steps:
1. Select a horizon.
2. Click **Training lines**.
3. Tick the lines to hold out.

Expected result: A list appears with a count of training and held-out picks. Held-out lines are never used for training. Picks where a training line crosses a held-out line are used only for scoring. The choice is saved with the project state.

Common problems: "No line has 8 or more picks yet" means pick whole inlines or crosslines first.
