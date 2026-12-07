# Pelvis/C7 point model (team-trained, experimental)

`pelvis-student-v4.json` is a small fully connected network (2 hidden layers × 64) trained by the team
(off-repo scripts: `body-model-try/distill2/train_eval2.py` recipe `v4`, export `export_v4.py`, seed 0). It maps one
frame of MediaPipe Pose Landmarker Heavy landmarks to estimated skin-marker positions C7, PSIS L/R and ASIS L/R in
video pixels. The file contains only network weights and input/output normalisation constants (means/standard
deviations over all training frames); no video, image or per-person landmark is included.

## What it was trained on

| Source | Used for | Licence status (as checked by the team) |
|---|---|---|
| OpenCap LabValidation dataset (Uhlrich et al., 2023, "OpenCap: Human movement dynamics from smartphone videos", PLOS Comput Biol): 4 people, squat and sit-to-stand videos with motion capture | input landmarks; **targets = projected mocap markers** | labelled "Apache 2.0 Use Agreement" on the SimTK download page (project `opencap`, LabValidation_withVideos.zip); full agreement text not reviewed |
| "Multi-View Fitness Exercise Video Dataset" (26 people, 7 exercises, front/side/diagonal): most of the input frames | input landmarks; targets from the teacher below | CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); Duddela Sai Prashanth, Priya Kamath, Rakshith Bhandary, S Ashlesh Pai, Pratham PN, Advith P, Abhishek Mashetty, Mendeley Data, v3, DOI 10.17632/kgbb3yn47p.3 |
| HSMR (Xia et al., 2025, "Reconstructing Humans with a Biomechanically Accurate Skeleton", CVPR) | teacher model that produced virtual markers | code: MIT licence |
| SKEL body model (Keller et al., 2023, "From Skin to Skeleton", SIGGRAPH Asia), used inside HSMR | teacher body model | "Software Copyright License for non-commercial scientific research purposes" |
| OSSO (Keller et al., 2022, "OSSO: Obtaining Skeletal Shape from Outside", CVPR) | locating bony landmarks on the teacher body | "Software Copyright License for non-commercial scientific research purposes" |

**Use restriction: non-commercial scientific research and education only.** SKEL and OSSO are licensed for
non-commercial research/education and forbid using them to train networks for commercial, military, surveillance or
defamatory use; their files are not redistributed here (this file holds only a small network trained partly on labels
derived with them). Do not use this model commercially. Academic proof of concept for the NTU course
醫學電資創意整合專題; published by the team after reviewing the licences above (2026-12-08).

## Accuracy

Leave-one-person-out (same recipe, the person being tested left out of training), 2D distance to mocap markers,
median over frames, mean of 3 training seeds: about 2.6–2.8 cm in side and front views of a squat; about 2.3–3.0 cm in
oblique views and sit-to-stand, but not better in every clip (e.g. one person's ASIS ≈ 4.4 cm). The deployed file is
seed 0 trained on all 4 people, so it has no held-out score of its own. 4 people, one lab; phone videos at home are not
yet tested. See docs/updates/iteration-32-pelvis-student-points.md. Not a clinical measurement.
