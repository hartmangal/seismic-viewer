# Zeuglodon Interpreter (seismic viewer)

A browser-based seismic viewer and interpretation tool. It runs locally in the
browser. Seismic data and models are not uploaded anywhere.

Live page: https://hartmangal.github.io/seismic-viewer/

## Licence

Copyright (c) 2026 Gal Hartman. All rights reserved.

See the LICENSE file. No permission is granted to use, copy, modify or
distribute this code without written permission from the copyright owner.

## Third-party data and attribution

- This repository contains no third-party seismic data and no third-party code.
  Every script is local; nothing is loaded from a CDN.
- The demo cube and demo 2D line are generated in the browser from synthetic
  data.
- The F3 Netherlands survey (dGB Earth Sciences, distributed through the
  TerraNubis Open Seismic Repository, listed as CC BY-SA 3.0) is not bundled
  and is not fetched by the app. If you load F3 from your own copy, the data
  stays on your computer and its own licence terms apply. Obtain it from
  https://terranubis.com/datainfo/F3-Demo-2023.
- The bundled demo models (models/) were trained on synthetic data only. No
  third-party model weights are included.
- Methods cited in code comments (for example Smith and Gidlow 1987, Gassmann
  fluid substitution) are published methods, not copied code.
