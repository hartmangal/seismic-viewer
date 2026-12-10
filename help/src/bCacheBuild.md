---
id: bCacheBuild
title: Build cache…
type: action
status: DRAFT: written from the code and its on-screen messages on 2026-12-09, not yet walked through in the live app
app_version: unversioned
keywords: []
controls: [bCacheBuild]
---
Purpose: Build a cache folder from the SEG-Y file that is loaded, so a very large cube opens quickly next time.

Steps:
1. Load the SEG-Y file.
2. Click **Build cache…**. A window shows the file, the cube size and the estimated cache size.
3. Click **Pick folder and build** and choose where to write it.

Expected result: A progress line shows the percent. At the end it says "Cache built" with the tile count and cube size.

Common problems: Load a SEG-Y first, otherwise there is nothing to build.
