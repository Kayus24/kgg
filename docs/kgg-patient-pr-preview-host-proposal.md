# Host-Vorschlag für #377

Diese Änderungsskizze gehört zur späteren Aktivierung. Ziel ist der verifizierte
UI-Lab-Host mit dem bestehenden Launcher und der bestehenden Dispatch-Registry.

```diff
  KGG_GITHUB_WORKFLOW_OPERATIONS
+ submitKggVerifiedPatientPrPreview
+   repository: Kayus24/kgg
+   workflow: kgg-patient-pr-preview.yml
+   ref: refs/heads/main
+   inputs: source_pr, expected_head_sha, verified_run_id
```

Alle drei Felder sind Pflicht. PR- und Run-ID sind positive Dezimalzahlen, der
Head ist ein vollständiger 40-stelliger hexadezimaler SHA. Die Route akzeptiert
keinen Workflow-Ref, keinen Zielhost, keinen Payload und keinen Modus vom
Aufrufer. Bei Dispatch bleibt der Status bis zur Prüfung des exakten Runs und
seines öffentlichen Ergebnisses ausstehend. Die bisherige Allowlist bleibt bis
zu einem gesondert autorisierten Host-Rollout aktiv.

Die Registrierung erfordert die gesonderte Freigabe für diesen Infrastruktur-PR.
Zur späteren Inbetriebnahme gehört das GitHub-Environment
`patient-pr-preview` in Kayus24/kgg mit ausschließlich `main` als zulässigem
Deployment-Branch und dem Environment-Secret
`KGG_PATIENT_PREVIEW_PUBLISH_TOKEN`, ausschließlich mit Contents-Write für
Kayus24/kgg-patient-preview. Vor Host-Opt-in Launcher und Registry sichern,
Vorschlags-Diff und Workflow-Ref prüfen und bei einem Fehlschlag den gesicherten
Launcher zurückspielen. Die bestehenden GPT- und Live-Aktionen behalten ihre
vorhandenen Gates.

Der Workflow verlangt einen offenen Same-Repo-PR mit `kgg-no-release` und
einen erfolgreichen, aktuellen Required-Gate-Run für den exakten PR-Head
gegen aktuelles Main. Er übernimmt bis zu vier Änderungen an vorhandenen
Patienten-Runtime-Dateien und höchstens drei neue versionierte PNG-Icons
(192, 512 und maskable-512; maximal 1 MB je regulärem Git-Blob). Die neuen
Icons benötigen einen passenden PNG-Header und die benannten Abmessungen;
Browser-Smokes prüfen anschließend das erzeugte Preview ohne Schreibzugang.
Unterstützende Patienten-Tests, generierte Quelldokumentation sowie die genau
benannten Paket-, PWA-Vertrags- und Parity-Dateien werden weder ausgeführt noch
veröffentlicht. Der Publisher übernimmt keine CI-Definition aus dem PR.
Bei Remote-Erfolg mit ausstehendem Pages-Rollout den laufenden Stand unter
der veröffentlichten Meta-URL prüfen. Der unveränderliche Pfad verhindert
einen zweiten Push desselben PR-Heads.

## Update 2026-11-29: automatic start, no host route

Decision (Kayus, 2026-11-29): `kgg-patient-pr-preview.yml` now also starts by itself via `workflow_run`
after every completed "KGG Required Gate" run. The `kgg-no-release` label on the PR is the approval.
The `resolve` job only continues for a successful same-repo `pull_request` gate run bound to exactly one PR,
then runs `kgg_patient_pr_preview.py eligible` (the same PR, label, head, CI run and file-scope checks as
`build`) and skips previews that are already published. Anything else is a clean skip with a reason in the
step summary. `stage`/`publish` are unchanged; publishing still runs only in the protected
`patient-pr-preview` environment. The UI Lab host operation `submitKggVerifiedPatientPrPreview` described
above is no longer needed. `workflow_dispatch` stays available for manual runs.
