/** Piopio's pi extensions (docs/spec/05-build §4). Each works in Piopio (with a bridge) and in the pi CLI. */
export { approvalsExtension, describe, DENIED_PREFIX, type ApprovalAnswer, type ApprovalBridge, type ApprovalRequest } from "./approvals.js";
export { checkpointsExtension, type CheckpointBridge } from "./checkpoints.js";
export { PLAN_ENTRY, planExtension, planFrom, type PlanAnswer, type PlanBridge, type PlanHandle } from "./plan.js";
export { subagentsExtension, type SubagentBridge, type TaskInput, type TaskResult } from "./subagents.js";
export { todosExtension, type Todo, type TodoStatus } from "./todos.js";
export { notifyExtension, type NotifyBridge, type Question } from "./notify.js";
export { commandSegments, commandSites, readOnlyCommand, readsOnly, decide, deniedCommand, suggestCommandRule, type ApprovalMode, type Decision, type Rule, type RuleKind } from "./policy.js";
export { CODING_AGENT_SETUP, type CodingAgentId, credentialAt, credentialBelow, credentials, openedPaths, physical, piopioHome, PROJECT_CONTROL, PROJECT_CONTROL_DIRS, projectControlAt, projectPath, readProjectFile, under, unresolved, within, type Credential, type PathContext } from "./paths.js";
export { CHECK_FILES, checkFrom, TIMEOUT_MS as CHECK_TIMEOUT_MS, type CheckRun, detectCheck, diagnosticsExtension, DIAGNOSTICS_ENTRY, MAX_CHECK_ROUNDS, problemsIn, runCheck, type DiagnosticsBridge } from "./diagnostics.js";
export { backgroundExtension, MAX_RUNNING, type Launch, ProcessManager, startedText, startInBackground, type BackgroundProcess } from "./background.js";
export { ACTIVITY_LABEL, confine, IN_BACKGROUND, LABEL_GUIDELINE, networkHint, OUTSIDE_PROJECT, proxyEnv, SANDBOX_EXEC, sandboxArgv, sandboxCacheEnv, sandboxExtension, sandboxHidden, sandboxProfile, sandboxProtected, sandboxRoots, sandboxShims, sandboxUnavailable, signedOut, seatbeltProfile, shellQuote, type FilteredNetwork, type SandboxBridge } from "./sandbox.js";
export { presentExtension, presentedFiles, MAX_PRESENTED, type PresentedFile } from "./present.js";
export { continuation, goalExtension, goalFrom, goalPrompt, GOAL_ENTRY, MAX_ROUNDS, type Goal, type GoalBridge, type GoalStatus } from "./goal.js";
export { MAX_REVIEWED_COMMAND, parseVerdict, REVIEW_SYSTEM, reviewable, reviewPrompt, type Verdict } from "./review.js";
export { outsideText } from "./outside.js";
export { filterSocket } from "./sandbox-linux.js";
export { GIT_MISSING, gitMissing } from "./developer-tools.js";
