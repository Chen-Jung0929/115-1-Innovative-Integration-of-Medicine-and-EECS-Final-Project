# Pelvis/C7 point model (team-trained, experimental)

**Current files (ADR-120, 2026-12-14): `pelvis-student-v5-full.json` and `pelvis-student-v5-heavy.json`.** Same recipe,
network size, sources and licences as v4 below, but the mocap-labelled part now has **9 LabValidation people**
(subject2/3/4/5/7/8/9/10/11) instead of 4, and there is one file per MediaPipe variant: the `-full` file was trained with
the LabValidation frames' Full landmarks (the fitness-dataset teacher frames keep their Heavy landmarks), the `-heavy`
file with Heavy landmarks. The app picks the file by the session's pose model (Heavy research rerun → `-heavy`,
everything else → `-full`). Export: off-repo `body-model-try/distill2/export_pelvis9.py`, seed 0. Leave-one-person-out
(9 people, 2 seeds, squat, Full landmarks, `pelvis_full_eval.md`): median 2D distance to the mocap markers about
1.8–2.9 cm (side and front); on the 5 people v4 never saw, side C7 2.5 → 1.6 cm and side ASIS 3.9 → 2.3 cm, PSIS about
the same, front ASIS 1.9 → 2.2 cm. The pelvic angle computed from these points was not better on those 5 people
(3.3° → 4.7°), and for 2 people (subject5/9) the mocap pelvis moves only ~10–11° in a squat; the app's pelvic-tilt number
does not come from this model. Not a clinical measurement; non-commercial research/education only (below).

## Earlier version (v4, replaced)

`pelvis-student-v4.json` was a small fully connected network (2 hidden layers × 64) trained by the team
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

## angles-student-v1.json (knee/hip flexion, ADR-112)

Same network size and input features as above (`body-model-try/distill2/all_angles.py` recipe, export
`export_angles.py`, seed 0, all 9 people). It maps one frame of MediaPipe Heavy landmarks to 3D joint angles (knee and
hip flexion L/R, ankle dorsiflexion L/R, trunk lean, shank incline L/R; the app shows only knee and hip). **Targets are
motion-capture angles only**: OpenCap LabValidation, 9 people (subject2/3/4/5/7/8/9/10/11), squat and sit-to-stand, 5
cameras. No HSMR/SKEL/OSSO output is used for this file. Leave-one-person-out, side view of a squat, near leg, mean of 3
seeds, change from standing (what the app shows): knee 3.9° (the app's 2D formula 4.5°), hip 4.8° (2D 6.3°). One lab, 9
people, phone videos untested; not a clinical measurement. Same non-commercial research/education restriction as above.

## angles-student-v2-full.json (knee/hip flexion on Full landmarks, ADR-115; replaced by v3 below, no longer in this folder)

Same recipe, network size and training people as angles-student-v1.json, but trained on MediaPipe Pose Landmarker
**Full** landmarks of the same LabValidation videos (the web app's default for uploads). Targets are motion-capture angles
only (no HSMR/SKEL/OSSO output). Leave-one-person-out, both legs, change from standing with the app's own standing rule:
side view knee 4.5°, hip 5.3°; clips the app calls frontal knee 5.3°, hip 4.8°. The app uses this file only for sessions
analysed with the official Full bundle. One lab, 9 people, phone videos untested; not a clinical measurement. Same
non-commercial research/education restriction as above.

## angles-student-v3-full.json (knee/hip flexion, more movements, ADR-182)

Current angle file for sessions analysed with the official Full bundle. Same input features as v2; two networks (2 hidden
layers × 64, seeds 0 and 1) averaged and stored as one network of twice the width. Contains only weights and
normalisation constants, no video, image or per-person landmark. Targets are motion-capture angles only (no
HSMR/SKEL/OSSO output).

| Source | Used for | Licence |
|---|---|---|
| OpenCap LabValidation (Uhlrich et al., 2023), 9 people: squat, sit-to-stand, walking, drop landings | input landmarks and mocap angles | as listed above |
| REHAB24-6 (A. Černek, J. Sedmidubský, P. Budíková, "REHAB24-6: Physical Therapy Dataset for Analyzing Pose Estimation Methods", SISAP 2024, DOI 10.1007/978-3-031-75823-2_2), 10 people: arm raises, arm V–W, table push-ups, leg raises, lunges, squats | input landmarks and mocap angles (hip shifted by 6.5° to the OpenCap definition) | CC BY-NC 4.0 (https://creativecommons.org/licenses/by-nc/4.0/) |

**Non-commercial research/education only.** Person-held-out errors by movement and view, and what it is not good at:
docs/updates/more-movements-model.md. Two labs, 19 people, phone videos untested; not a clinical measurement. The activity
recogniser in `src/app/activityWeights.ts` was also trained on landmarks from REHAB24-6, the fitness dataset above and
OpenCap, so the same non-commercial restriction applies to it.
