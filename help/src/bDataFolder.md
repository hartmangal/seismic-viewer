---
id: bDataFolder
title: Open data folder…
type: action
status: DRAFT: written from the code and its on-screen messages on 2026-12-09, not yet walked through in the live app
app_version: unversioned
keywords: []
controls: [bDataFolder]
---
Purpose: Link the folder where your SEG-Y files live. The app then finds SEG-Y files and caches in it by itself and builds caches next to your data.

Steps:
1. Click **Open data folder…**.
2. Pick the folder.
3. If it holds more than one SEG-Y, choose one by number.

Expected result: Status line: "Data folder linked: N SEG-Y file(s), M cache folder(s)". A matching cache opens silently after a fingerprint check. The choice is remembered on this computer.

Common problems: If the folder has no SEG-Y files the status line says so; pick another folder.
