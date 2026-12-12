# Security

## Reporting a problem

Please report security problems privately, through GitHub's
[private vulnerability reporting](https://github.com/antonioaragues/piopio/security/advisories/new), not in a public
issue. Say what you found, how to reproduce it, and which version of Piopio (Help › About Piopio) you tried.

You'll get an answer within a week. Fixes ship in the next release, and the release notes credit you if you'd like.

## Supported versions

Only the latest release gets security fixes. Piopio updates itself; check for updates from the app's menu.

## What Piopio defends against

[docs/spec/47-security-model.md](docs/spec/47-security-model.md) lists who Piopio defends against, what it guarantees
and where each guarantee lives in the code. A report that breaks one of those guarantees is a security problem. One
that needs an unsandboxed program already running as you (§1 T7) usually isn't.
