# The daily black box suite

`black-box-schedule.yml` runs the full suite each day on `main`, and on
request. It is not a check of a pull request or of the merge queue. The project
owns this workflow. `black-box-suite.yml` of the template is not used, because
it has no Memex backend.

Each group of `scripts/ci/black-box-groups.mjs` is one GitHub job with a test
backend of its own. `scripts/ci/run-black-box.mjs <group>` runs a group, also on
your computer. The `backend` group runs the backend tests that pull requests
leave out because they need a key. The same file lists what the suite leaves
out, and the report repeats that list.

- **Keys:** the secrets `E2E_OPENROUTER_API_KEY` and `E2E_STRIPE_SECRET_KEY`
  (test mode) go only to runs on `main`. A manual run on another branch has no
  keys, so the scenarios that need one fail. A report file that contains a key
  is deleted before the upload, and the group fails.
- **Cost:** the suite does not start when the OpenRouter key has no spending
  limit or nothing left. The run summary shows the spend of the run and of a
  month at that rate. Other work with the same key at that time counts too.
- **Result:** the last jobs join the reports. They fail when a test failed, a
  group has no report, or a scenario file did not run. A failed full run opens
  or updates one issue with the label `black-box-failure`, and the next passed
  run closes it. A manual run of one group reports only in its own summary.
