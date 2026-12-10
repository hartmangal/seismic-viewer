---
id: wf-load-cube
title: Open a large SEG-Y cube or cache
type: workflow
status: DRAFT (from code, needs live walkthrough)
app_version: unversioned
keywords: [segy, cube, cache, f3, big data, folder]
controls: [bDataFolder,bCache,bCacheBuild,bCacheGo,bSlice]
---
Purpose: work with SEG-Y data that stays on your computer.

1. Click **Open data folder...** and pick the folder with your SEG-Y files, or
2. For very large cubes click **Build cache...**, then **Pick folder and build**.
3. Later, **Open cache folder...** reopens a built cache.
4. **Load time slice** shows a slice.
Expected: the cube opens locally. Nothing is uploaded.
