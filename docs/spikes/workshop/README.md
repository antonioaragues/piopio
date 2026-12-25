# The workshop: a server's commands in a container of their own

2026-12-25. For factories on a Piopio Server (docs/spec/56, SF37). The question: can commands be kept from Piopio's keys,
and to the network filter, with Docker's protections left on? **Yes, for what's tried here.**

    corepack pnpm build && docs/spikes/workshop/run.sh      # Docker; about 4 s once node:22-bookworm is there

- `runner.mjs` is the workshop's only service: it runs each command as its project's own Linux user.
- `engine.mjs` stands for the engine, with Piopio's real `NetworkFilter`: it has the keys and the network, never mounts
  the projects' files, and checks what the workshop can't do.
- `run.sh` starts both. The workshop has no network, a read-only system, `no-new-privileges`, Docker's seccomp profile
  and five capabilities, all in Docker's default set.

## What it showed

14 checks pass (Docker 29.10, Linux 6.18, x86-64): commands work, with input, errors, exit codes and 50 MB of output;
no key, environment, engine socket or Docker socket within reach; one project can't read, write or stop another's; curl,
Node, Python, git and npm go through the filter with a token per project, and nothing goes round it; a commit is
published from a bundle without its hooks or settings running beside the keys. A command costs about 2.5 ms more.

With the two barriers taken away (the engine's data mounted and the same user) the first check on keys fails, as it
should, and the run was stopped there: it hung. With only the data mounted they all still pass, since the user is
another.

- **`--init` is needed:** without it, what commands leave behind stays as zombies.

## Not tried

A machine with AppArmor or SELinux, arm64, rootless Docker, a real registry over HTTPS, a real project's checks, the
engine itself on top of it, and limits on memory and disk.
