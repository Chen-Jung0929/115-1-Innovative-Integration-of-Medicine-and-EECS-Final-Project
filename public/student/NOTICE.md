# Pelvis/C7 point model (team-trained, experimental)

`pelvis-student-v4.json` is a small fully connected network (2 hidden layers × 64) trained by the team
(off-repo scripts: `body-model-try/distill2/train_eval2.py` recipe `v4`, export `export_v4.py`, seed 0). It maps one
frame of MediaPipe Pose Landmarker Heavy landmarks to estimated skin-marker positions C7, PSIS L/R and ASIS L/R in
video pixels. The file contains only network weights and input/output normalisation constants (means/standard
deviations over all training frames); no video, image or per-person landmark is included.

## What it was trained on

| Source | Used for | Licence status (as checked by the team) |
|---|---|---|
| OpenCap LabValidation dataset (Uhlrich et al., 2023, "OpenCap: Human movement dynamics from smartphone videos", PLOS Comput Biol): 4 people, squat and sit-to-stand videos with motion capture | input landmarks; **targets = projected mocap markers** | to be confirmed from the dataset page before public release |
| "Multi-View Fitness Exercise Video Dataset" (26 people, 7 exercises, front/side/diagonal): most of the input frames | input landmarks; targets from the teacher below | the copy's README states no licence; to be confirmed |
| HSMR (Xia et al., 2025, "Reconstructing Humans with a Biomechanically Accurate Skeleton", CVPR) | teacher model that produced virtual markers | code: MIT licence |
| SKEL body model (Keller et al., 2023, "From Skin to Skeleton", SIGGRAPH Asia), used inside HSMR | teacher body model | MPI licence for non-commercial research (check terms) |
| OSSO (Keller et al., 2022, "OSSO: Obtaining Skeletal Shape from Outside", CVPR) | locating bony landmarks on the teacher body | "Software Copyright License for non-commercial scientific research purposes" |

Academic proof of concept only. Because the teacher labels come from non-commercial research models and the dataset
licences are not yet confirmed, the team must confirm that publishing these derived weights is allowed before this
file is merged into a public branch or used outside the course.

## Accuracy

Leave-one-person-out (same recipe, the person being tested left out of training), 2D distance to mocap markers,
median over frames, mean of 3 training seeds: about 2.6–2.8 cm in side and front views of a squat; about 2.3–3.0 cm in
oblique views and sit-to-stand, but not better in every clip (e.g. one person's ASIS ≈ 4.4 cm). The deployed file is
seed 0 trained on all 4 people, so it has no held-out score of its own. 4 people, one lab; phone videos at home are not
yet tested. See docs/updates/iteration-32-pelvis-student-points.md. Not a clinical measurement.
