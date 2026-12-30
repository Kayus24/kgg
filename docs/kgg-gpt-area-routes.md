# KGG GPT Area Routes

Generated from `kgg-update/src` modular source. Use this before loading source chunks.

## tablet-layout

- Triggers: `tablet`, `layout`, `splitter`, `spaltenbreite`, `uebungsdatenbank`, `planbereich`
- Source chunks: `docs/kgg-gpt-source/chunk-v2-22071abd1ef89599.md`, `docs/kgg-gpt-source/chunk-v2-6312112f51263fc5.md`, `docs/kgg-gpt-source/chunk-v2-48801c41482633dd.md`, `docs/kgg-gpt-source/chunk-v2-4e4bba2570e8d879.md`, `docs/kgg-gpt-source/chunk-v2-0ffc8faf5f3faee7.md`, `docs/kgg-gpt-source/chunk-v2-8b9415d4864a23cd.md`, `docs/kgg-gpt-source/chunk-v2-6f72c87927a47a34.md`
- Tests: `cmd /c release-pipeline\run-kgg-tests.cmd --level critical`; `cmd /c release-pipeline\run-kgg-tests.cmd --suite ui-stability --level regression`
- Notes: Plus/Minus controls scale; horizontal drag controls the left column width.
- Markers:
  - `tabletLayoutFreeTools`: `docs/kgg-gpt-source/chunk-v2-6312112f51263fc5.md` from `kgg-update/src/document/head-ui.html` line 1775
  - `tabletLayoutResizeHandle`: `docs/kgg-gpt-source/chunk-v2-6312112f51263fc5.md` from `kgg-update/src/document/head-ui.html` line 1714
  - `--kgg-tablet-left-col`: `docs/kgg-gpt-source/chunk-v2-6312112f51263fc5.md` from `kgg-update/src/document/head-ui.html` line 1813
  - `--kgg-tablet-ui-scale`: `docs/kgg-gpt-source/chunk-v2-22071abd1ef89599.md` from `kgg-update/src/document/head-ui.html` line 744
  - `updateTabletLayoutHandle`: `docs/kgg-gpt-source/chunk-v2-0ffc8faf5f3faee7.md` from `kgg-update/src/runtime/app-core.html` line 7273
  - `initTabletLayoutControls`: `docs/kgg-gpt-source/chunk-v2-8b9415d4864a23cd.md` from `kgg-update/src/runtime/app-core.html` line 7413

## phone-layout

- Triggers: `phone`, `handy`, `dock`, `drawer`, `scan button`, `759`
- Source chunks: `docs/kgg-gpt-source/chunk-v2-9f1665a8c66bc58a.md`, `docs/kgg-gpt-source/chunk-v2-64eef714e30faee7.md`, `docs/kgg-gpt-source/chunk-v2-22071abd1ef89599.md`, `docs/kgg-gpt-source/chunk-v2-48801c41482633dd.md`, `docs/kgg-gpt-source/chunk-v2-7148376ffc56b310.md`, `docs/kgg-gpt-source/chunk-v2-f4b2d210c83d4148.md`, `docs/kgg-gpt-source/chunk-v2-ef0b58c6b5b2bf0a.md`, `docs/kgg-gpt-source/chunk-v2-ff09e6b1ba093e76.md`, `docs/kgg-gpt-source/chunk-v2-45550afade9ceee6.md`
- Tests: `cmd /c release-pipeline\run-kgg-tests.cmd --level critical`; `cmd /c release-pipeline\run-kgg-tests.cmd --suite ui-stability --level regression`
- Notes: Do not change the 759/760 px breakpoint incidentally.
- Markers:
  - `kggPhoneAdminMenu`: `docs/kgg-gpt-source/chunk-v2-ef0b58c6b5b2bf0a.md` from `kgg-update/src/patches/v041-ui-mini-series.html` line 11
  - `phonePhotoMenuToggle`: `docs/kgg-gpt-source/chunk-v2-ef0b58c6b5b2bf0a.md` from `kgg-update/src/patches/v041-ui-mini-series.html` line 11
  - `kggPhoneHasPlan`: `docs/kgg-gpt-source/chunk-v2-ef0b58c6b5b2bf0a.md` from `kgg-update/src/patches/v041-ui-mini-series.html` line 45
  - `phoneTextFocus`: `docs/kgg-gpt-source/chunk-v2-48801c41482633dd.md` from `kgg-update/src/document/head-ui.html` line 2670
  - `max-width:759px`: `docs/kgg-gpt-source/chunk-v2-9f1665a8c66bc58a.md` from `kgg-update/src/metadata/patch-rules.html` line 118

## qr-patient

- Triggers: `qr`, `patient`, `patienten-app`, `plan qr`
- Source chunks: `docs/kgg-gpt-source/chunk-v2-39b50a65c5eb82c6.md`, `docs/kgg-gpt-source/chunk-v2-91a70596533f4f5f.md`, `docs/kgg-gpt-source/chunk-v2-149070a0516344a4.md`, `docs/kgg-gpt-source/chunk-v2-a6dfa65d425cc4c6.md`, `docs/kgg-gpt-source/chunk-v2-c16fba869ef95a8f.md`, `docs/kgg-gpt-source/chunk-v2-cf772861f8fca48b.md`, `docs/kgg-gpt-source/chunk-v2-2326cf918c4fc7f6.md`, `docs/kgg-gpt-source/chunk-v2-0ffc8faf5f3faee7.md`, `docs/kgg-gpt-source/chunk-v2-8b9415d4864a23cd.md`, `docs/kgg-gpt-source/chunk-v2-6f72c87927a47a34.md`, `docs/kgg-gpt-source/chunk-v2-45550afade9ceee6.md`, `docs/kgg-gpt-source/chunk-v2-32f6f17628f0aeb6.md`
- Tests: `cmd /c release-pipeline\run-kgg-tests.cmd --level critical`; `cmd /c release-pipeline\run-kgg-tests.cmd --suite patient-scan --level regression`
- Notes: Patient output must not expose raw JSON, Base64 or debug payloads.
- Markers:
  - `finishWithPatientApp`: `docs/kgg-gpt-source/chunk-v2-cf772861f8fca48b.md` from `kgg-update/src/runtime/app-core.html` line 5449
  - `KGGH2`: `docs/kgg-gpt-source/chunk-v2-149070a0516344a4.md` from `kgg-update/src/runtime/kgg-plan-format.html` line 7
  - `KGGH3`: `docs/kgg-gpt-source/chunk-v2-39b50a65c5eb82c6.md` from `kgg-update/src/metadata/changelog.html` line 145
  - `makeKggH3ShareUrl`: `docs/kgg-gpt-source/chunk-v2-c16fba869ef95a8f.md` from `kgg-update/src/runtime/app-core.html` line 5148
  - `tryApplyKggSetupFromHash`: `docs/kgg-gpt-source/chunk-v2-a6dfa65d425cc4c6.md` from `kgg-update/src/runtime/app-core.html` line 3458
  - `openKggTherapistAppOnlyQr`: `docs/kgg-gpt-source/chunk-v2-6f72c87927a47a34.md` from `kgg-update/src/runtime/app-core.html` line 7828
  - `handleQrRaw`: `docs/kgg-gpt-source/chunk-v2-0ffc8faf5f3faee7.md` from `kgg-update/src/runtime/app-core.html` line 7136

## camera-qr

- Triggers: `kamera`, `camera`, `automatischer qr`, `zoom`, `webview`, `barcode detector`
- Source chunks: `docs/kgg-gpt-source/chunk-v2-0ffc8faf5f3faee7.md`, `docs/kgg-gpt-source/chunk-v2-32f6f17628f0aeb6.md`
- Tests: `cmd /c release-pipeline\run-kgg-tests.cmd --level critical`; `cmd /c release-pipeline\run-kgg-tests.cmd --suite ui-stability --level regression`; `cmd /c release-pipeline\run-kgg-tests.cmd --suite camera-qr --level regression`; `cmd /c release-pipeline\run-kgg-tests.cmd --suite patient-scan --level regression`
- Notes: Browser QR logic and Android WebView video permission are separate contracts. Never force zoom or audio.
- Markers:
  - `KGGNativeCamera`: `docs/kgg-gpt-source/chunk-v2-0ffc8faf5f3faee7.md` from `kgg-update/src/runtime/app-core.html` line 7049
  - `getCameraCapabilities`: `docs/kgg-gpt-source/chunk-v2-0ffc8faf5f3faee7.md` from `kgg-update/src/runtime/app-core.html` line 7166
  - `handleQrRaw`: `docs/kgg-gpt-source/chunk-v2-0ffc8faf5f3faee7.md` from `kgg-update/src/runtime/app-core.html` line 7136
  - `LIVE_VARIANTS`: `docs/kgg-gpt-source/chunk-v2-32f6f17628f0aeb6.md` from `kgg-update/src/patches/v061-cross-app-live-qr-camera.html` line 10
  - `getUserMedia`: `docs/kgg-gpt-source/chunk-v2-0ffc8faf5f3faee7.md` from `kgg-update/src/runtime/app-core.html` line 7167

## pdf

- Triggers: `pdf`, `druck`, `trainingsplan`
- Source chunks: `docs/kgg-gpt-source/chunk-v2-1c7d66f373a9e683.md`, `docs/kgg-gpt-source/chunk-v2-10ab656515746c5a.md`, `docs/kgg-gpt-source/chunk-v2-c16fba869ef95a8f.md`, `docs/kgg-gpt-source/chunk-v2-cf772861f8fca48b.md`, `docs/kgg-gpt-source/chunk-v2-8b9415d4864a23cd.md`, `docs/kgg-gpt-source/chunk-v2-2e9fa891c1ef2855.md`
- Tests: `cmd /c release-pipeline\run-kgg-tests.cmd --level critical`
- Notes: PDF changes need bounded thumbnail/card behavior.
- Markers:
  - `finishWithPdf`: `docs/kgg-gpt-source/chunk-v2-cf772861f8fca48b.md` from `kgg-update/src/runtime/app-core.html` line 5431
  - `KGGOfflineJsPDF`: `docs/kgg-gpt-source/chunk-v2-1c7d66f373a9e683.md` from `kgg-update/src/runtime/pdf-offline.html` line 110
  - `attachKggPdfExerciseThumbnails`: `docs/kgg-gpt-source/chunk-v2-10ab656515746c5a.md` from `kgg-update/src/runtime/app-core.html` line 4428

## android-apk

- Triggers: `apk`, `android`, `preview app`, `icon`
- Source chunks: `docs/kgg-gpt-source/chunk-v2-f260671ce6ecc093.md`, `docs/kgg-gpt-source/chunk-v2-323e681e9d93a5e8.md`, `docs/kgg-gpt-source/chunk-v2-1877bc8157937ada.md`
- Tests: `cmd /c release-pipeline\run-kgg-tests.cmd --level critical`; `GitHub android-wrapper-check must build assemblePreviewDebug when APK output matters.`
- Notes: Android/APK is protected unless Max explicitly asks for it.
- Markers:
  - `KGGAndroidPdf`: not found
  - `KGGNativeSync`: `docs/kgg-gpt-source/chunk-v2-f260671ce6ecc093.md` from `kgg-update/src/runtime/app-core.html` line 796
  - `PREVIEW_MANIFEST_URL`: not found

## sync

- Triggers: `sync`, `paket`, `uebungsbank`, `peer`, `kollegen`
- Source chunks: `docs/kgg-gpt-source/chunk-v2-2677195ed0042624.md`, `docs/kgg-gpt-source/chunk-v2-a0cf3eb36d733d14.md`, `docs/kgg-gpt-source/chunk-v2-f260671ce6ecc093.md`, `docs/kgg-gpt-source/chunk-v2-323e681e9d93a5e8.md`, `docs/kgg-gpt-source/chunk-v2-1877bc8157937ada.md`, `docs/kgg-gpt-source/chunk-v2-a6dfa65d425cc4c6.md`, `docs/kgg-gpt-source/chunk-v2-d4ae4133b4e424b4.md`
- Tests: `cmd /c release-pipeline\run-kgg-tests.cmd --level critical`; `cmd /c release-pipeline\run-kgg-tests.cmd --suite sync --level regression`
- Notes: Sync export must exclude patients and secrets.
- Markers:
  - `KGGDataStore`: `docs/kgg-gpt-source/chunk-v2-2677195ed0042624.md` from `kgg-update/src/runtime/app-core.html` line 51
  - `kgg_sync_bundle`: `docs/kgg-gpt-source/chunk-v2-a6dfa65d425cc4c6.md` from `kgg-update/src/runtime/app-core.html` line 3568
  - `nativeExerciseBankSync`: not found
  - `KGGNativeSync`: `docs/kgg-gpt-source/chunk-v2-f260671ce6ecc093.md` from `kgg-update/src/runtime/app-core.html` line 796

## parser-textblocks

- Triggers: `parser`, `textblock`, `satz`, `ocr`
- Source chunks: `docs/kgg-gpt-source/chunk-v2-8f1d65551ab0d7a6.md`, `docs/kgg-gpt-source/chunk-v2-d243ede2930c2769.md`
- Tests: `cmd /c release-pipeline\run-kgg-tests.cmd --level critical`; `cmd /c release-pipeline\run-kgg-tests.cmd --suite textblocks --level regression`
- Notes: Parser and text-block behavior must not create bogus Satz cards.
- Markers:
  - `parseExerciseText`: not found
  - `textBlocks`: not found
  - `scanState`: `docs/kgg-gpt-source/chunk-v2-8f1d65551ab0d7a6.md` from `kgg-update/src/runtime/app-core.html` line 1989

## preview-gate

- Triggers: `preview`, `beta`, `test-html`, `custom gpt`, `write gate`
- Source chunks: `docs/kgg-gpt-source/chunk-v2-0716f1b769b4d086.md`, `docs/kgg-gpt-source/chunk-v2-46181594bc9c71b3.md`, `docs/kgg-gpt-source/chunk-v2-39b50a65c5eb82c6.md`, `docs/kgg-gpt-source/chunk-v2-9f1665a8c66bc58a.md`
- Tests: `python release-pipeline\kgg_gpt_payload_preflight.py --self-test`; `python release-pipeline\kgg_gpt_eval.py`
- Notes: A missing preview URL is not success; inspect the GitHub run first.
- Markers:
  - `kgg-gpt-preview-banner`: not found
  - `kgg-source-truth`: `docs/kgg-gpt-source/chunk-v2-0716f1b769b4d086.md` from `kgg-update/src/base-head.html` line 10
  - `kgg-changelog`: `docs/kgg-gpt-source/chunk-v2-39b50a65c5eb82c6.md` from `kgg-update/src/metadata/changelog.html` line 2
