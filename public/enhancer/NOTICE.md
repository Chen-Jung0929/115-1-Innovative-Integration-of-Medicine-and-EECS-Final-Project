# Marker enhancer weights (third-party, Apache-2.0)

`weights.bin` and the `mean` / `std` arrays in `meta.json` are the trained LSTM body model from
[stanfordnmbl/marker-enhancer](https://github.com/stanfordnmbl/marker-enhancer)
(`reference_models/lstm/body`, commit `3179260bbb4f21f8b114f059448def10bdd4443c`), licensed under the
Apache License 2.0 (full text: `LICENSE-marker-enhancer.txt`).

Modification: the Keras `weights.h5` tensors were re-packed unchanged (float32, same values) into one
little-endian binary blob; the layout is described in `meta.json`. The network is re-implemented in
TypeScript in `src/biomechanics/pelvisEnhancer.ts`.

Please cite: Falisse A, Uhlrich SD, Chaudhari AS, Hicks JL, Delp SL. Marker Data Enhancement for
Markerless Motion Capture. IEEE Transactions on Biomedical Engineering, 2025.
