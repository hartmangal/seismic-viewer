---
id: wf-learned-tracker
title: Learned horizon tracker (opt-in, local)
type: workflow
status: DRAFT (from code, not walked)
app_version: unversioned
keywords: [learned, tracker, learn, train, picks, hold-out, training lines, labels, model]
controls: [bTrkDemo,bTrkRun,bTrkLearn,bTrkReset,trkHold,trnList,trnExport]
---
Purpose: a local model that learns from your picks. Nothing is uploaded.

1. Click **Load tracker (bundled demo / kept copy)**, or pick horizons on several inlines and crosslines and click **Learn from my picks on this section**.
2. Click **Training lines** and tick lines to hold out. The learner never trains on them; they only score it.
3. Click **Hold-out check** to see the score.
4. Click **Track selected horizon on this section** to apply it.
5. **Export labels** saves your training labels. **Reset tracker** starts over.
