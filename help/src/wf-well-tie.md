---
id: wf-well-tie
title: Tie a well to seismic
type: workflow
status: DRAFT (from code, needs live walkthrough)
app_version: unversioned
keywords: [tie well synthetic, well, las, tops, checkshot, synthetic seismogram, wavelet]
controls: [projLas,projLasDemo,wTopGen,wTie,tBest,tZero,tCsClr,tWx]
---
Purpose: compare a synthetic seismogram with the seismic.

1. Click **Add well (LAS)** (or **Add generated test well** to practise).
2. Optional: **Add generated test tops**.
3. Open **Well tie (synthetic seismogram)**.
4. **Apply best shift** accepts the best match, **Shift = 0** undoes it.
5. **Export wavelet (CSV)** saves the wavelet.
Expected: the well shows on the section with a tie.
