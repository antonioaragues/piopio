# Backup and recovery

Settings › This Mac › Backup creates one `.piopiobackup` file, encrypted with a password you choose (typed twice, at least 8
characters). It's an Apple Encrypted Archive (`aea`, scrypt from the password, AES-CTR with HMAC; BackupArchive.swift):
nothing in it can be read without the password, not even file names, and the password can't be recovered. Choose a
location outside Piopio's data folder. The app stops the engine, copies its offline data, records a SHA-256 of every
file, seals the copy, opens it again with the password to verify every file, and restarts.
Current work stops and pending Build prompts are cancelled. Keep external pi CLI sessions idle during backup;
an incomplete external session record causes the backup to fail instead of silently losing history.

Included: chats and notebook databases/files, local agent databases/memory and definition folders (including
history), Build conversation files, engine settings, UI preferences, drafts, request receipts and additional-cost
history. A referenced missing file or symbolic link causes a visible error. The app does not follow symbolic
links into other folders. Complete engine data is copied, including any engine-managed isolated working copies.

Excluded: engine authentication tokens/sockets/locks, logs, rebuildable search indexes, macOS Keychain secrets,
external source project folders and remote memory services. Temporary chats are left out too, with their files: they
are meant to be gone within a day (the engine lists what is theirs in `backup-exclude.json`; the backup fails if that
list can't be read). The key that signs webhook trigger URLs (`hooks.key`) is not copied, since whoever has it can fire
your automations: after a restore Piopio makes a new one, so copy each webhook trigger's new URL into the service that
calls it. Provider/connector metadata may be restored, but
sign-ins may need reconnecting on another Mac. MCP/provider settings or conversation files may contain secrets
entered by the user: the backup is personal, sensitive data, protected by its password (until 2026-11-29 it was an
unencrypted folder), and Keychain secrets are not exported.
The development-only custom engine executable preference is not restored.

Restore asks for the backup's password (a folder backup from before 2026-11-29 needs none), decrypts it into a
temporary folder that's removed afterwards, and verifies every file before stopping the engine or changing data. It stages a new data folder, remaps
internal paths and recovered definition/conversation paths, then swaps the verified folder into place. Restored Build histories use isolated copies; existing CLI session files remain untouched and are not imported again as duplicates. External
project paths remain external; add the folders again if they moved to another Mac. Credentials stay in Keychain.
The previous data folder is retained alongside the restored folder as `Piopio-before-restore-<id>`; use Show in
Finder after restore to locate it. Failures during the swap put the previous folder back. Reopen the app to reload
all interface preferences. Agents resume their saved schedules after the engine restarts.

The manifest verifies corruption and completeness; it is not a signature proving who made the backup. Restore
only backups you trust. Old pending approvals whose actions were completed outside the restored snapshot must
be reviewed before approving them again.
