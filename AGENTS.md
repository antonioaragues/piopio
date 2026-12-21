# piopio


## Tests and builds: one heavy job at a time

Several sessions share this Mac. Tests and builds running at once slow all of them down.

- While working, run only the tests your change affects: `npx vitest run test/<file>.test.ts` in the package, or `scripts/swift-test.sh --filter <Suite>`.
- Run full suites once, when the change is finished, not after each edit.
- Run every heavy job through the shared lock, so sessions take turns. Heavy means a full test suite, `pnpm build` or `pnpm test` at the root, an unfiltered `scripts/swift-test.sh`, `xcodebuild`, `scripts/build-app.sh`, `scripts/build-phone.sh` or `scripts/phone-e2e.sh`:

  ```bash
  lockf -k /tmp/piopio-heavy.lock corepack pnpm test
  ```

  It waits for its turn, keeps the command's exit code, and releases the lock when the command ends. Use this same path from every worktree and copy of the repo.
- Start locked jobs in the background, since the wait can be long, and do other work meanwhile. Never skip the lock, delete its file, or stop another session's job.
- Don't put `lockf` inside a command that already holds the lock: it would wait forever.
- Don't split a suite into shards that run at the same time.
- Shut down an iOS simulator you booted once you're done with it.
