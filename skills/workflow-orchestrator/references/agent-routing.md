# Agent routing

Use the installed `workflow-orchestrator` directory, never a project copy. Here, `router` means `node <workflow-orchestrator>/scripts/aipilot-config.mjs`. Run it from the project root with Node 18 or newer. Do not download Pi, install a CLI or read credential files.

## Configuration

Configuration does not start a workflow or change its approvals. In Pi, use the native `/aipilot-config` command instead.

The user chooses settings. If the `configure` tool of the `aipilot` MCP server is available, follow `../../aipilot-config/SKILL.md` and stop. Otherwise use the steps below.

For an exact `manual`, `simple`, `advanced` or `status` shortcut, run the matching router command and show the result. Do not run discovery. A switch changes only the routing mode. Prefix a switch with `--global` only for an explicit global request.

With no shortcut, use the host's picker or numbered choices in chat. Do not pass user prose to the shell.

1. Run `router models`. Show the current routing mode and, unless it is Manual, the main agent. Offer these choices with one line of explanation each:
   - **Manual**: Switch models yourself using the host's controls.
   - **Simple**: Use one main model for the entire workflow.
   - **Advanced**: Set a different model for each stage.
2. Offer **Project** (default) or **Global**. A project setting overrides its global counterpart. For Manual, skip model choices, confirm the scope and save with `router [--global] manual`. It keeps existing assignments inactive until routing is re-enabled.
3. Offer the current host or a main CLI. Group the returned models by CLI. Offer only listed IDs and thinking levels. An empty list still permits the current host.
4. In Advanced, show each returned role except `default`. Offer **Inherit**, **Keep** or a listed model. Do not require a choice for every role.
5. Preview the changes. Explain that selected CLIs receive task details and may access project files. Offer **Save** or **Cancel**. Write nothing on cancellation.
6. Save once with `router [--global] simple|advanced [role=agent/model@effort ...]`. Use only validated role names, model IDs and effort values. Omit `@effort` for the CLI default. Use `default` for the main agent. Use `role=inherit` to remove an override. Omit unchanged settings. Use `router inherit` to remove only a project's mode override.
7. Report the effective configuration. If a model is unavailable, report that instead of guessing a replacement.

## Stage handoff

Skip this section in Pi and inside a routed CLI (`AIPILOT_ROUTED_STAGE=1`). The outer host owns questions, confirmations and stage transitions. Do not confuse routing mode with the workflow's execution mode. A route never grants permission to write, delegate, commit or transmit restricted data.

- Declare only the authorized stage. Never pick a model or a context strategy yourself.
- In Claude Code with `mcp__aipilot__stage`, call it alone with `stage` for each main stage, including orchestration and merge-back. Repeat when continuing in a new turn or after compaction. **Same session** means continue here, on the next request; do not also run the CLI. The override lasts for this turn or until the next declaration. For a **document handoff**, use the returned model in `router run` below. Never retry a failed lookup as a fork.
- Without a stage tool, run `router resolve <role>`. In Claude Code append `--session <uuid>` when available. `current host` means do the work here. Otherwise use the returned model in `router run` below. A lookup error stops the workflow.
- In Codex with the `aipilot` server's `stage` tool, call it alone with `stage` for each main stage, as in Claude Code. Follow its result exactly. **Same thread** means continue here. **Fork** or **Document handoff** means use the named model in `router run` below. With the experimental switch on, it may tell you to end the turn. If told to end the turn, reply with only the given line and do nothing else. AIPilot then starts one turn on the stage model in this thread. That turn is a routing notice, not user approval. Continue that stage only within the previously authorized scope. If the tool reports no TUI control, use `router resolve` below. On an error, stop.
- Interactive Codex can return `current host` even for an explicit model. Continue here without `router run`. The router checks the active shell call, project, model and any requested effort. Never infer a match from default settings or supply metadata yourself.
- Before a main stage CLI handoff, tell the user which CLI and model will receive the task. Respect the host's tool permissions.
- Run `router run <role> <agent/model>` with a bounded handoff on standard input. Use a quoted here-document or equivalent safe input. Never interpolate task content into a shell command. Append `--write` only for explicitly authorized stage writes. Never pass it to a judge or release check. In Claude Code, append `--session <uuid>` with the session ID from the orchestrator skill.
- For a CLI handoff to the host's provider, the router forks the host session when its ID is available. The stage model inherits the full conversation. A different provider, a judge or an unavailable session ID gets a document handoff. The report's first line names the context used. Never retry under another context to work around a failure.
- Include the request, approved scope, documents root, work-item, execution mode, granularity, decisions and verification evidence needed for this step, even for a fork. For a quick change, name the quick lane in place of the work-item, execution mode and granularity. Do not paste secrets or conversation history. Give judges only their prescribed inputs. For an arbiter, name Arbitration Mode.
- Transfer the main role to one CLI at a time. Do not edit concurrently. Inspect the report, changes and evidence before continuing. Relay user decisions only. An `AIPilot judge request:` is not a user question. Handle it immediately through Judge handoff below. Never treat a successful process exit as verification or approval.
- On an unavailable model, a failed command or an empty report, stop. Check for partial writes before retrying. Do not retry under another provider.

## Judge handoff

Code reviews and arbitration are automatic checks inside the authorized work. Do not announce a separate handoff or ask whether to run it. Respect host permissions, data restrictions and existing decision gates. Never use `stage` for a judge.

1. **Inside a routed CLI** (`AIPILOT_ROUTED_STAGE=1`), return `AIPilot judge request:` to the outer host. Include the role and inputs below. Do not start a judge or substitute your own verdict. The outer host runs the check and sends the report back to the requesting stage in its next authorized handoff. Include the work-item, scope and fresh evidence again. Repeat for every round without asking the user.
2. **In Pi**, follow the tagged `reviewer` calls in `workflow-orchestrator`. Do not use the CLI router.
3. **On other hosts**, call the `aipilot` server's `judge` tool when available (`mcp__aipilot__judge` in Claude Code). Pass `role`, the absolute project root as `projectDir`, and a bounded `handoff`. Never choose the model or effort. Only a `fresh judge` response calls for a native clean-context sub-agent.
4. **Without that tool**, run `router resolve <role>`. For `fresh judge`, use a native clean-context sub-agent. For `document handoff`, run `router run <role> <returned-model>` with the same handoff on stdin. Quote the input as in Stage handoff. Never pass `--write`. Stop on an unexpected route.

For `code-reviewer`, include the target work-item, review scope, review anchor and verification evidence. For Git, also pass the recorded ref as `anchor` (`--anchor <ref>`). Limit Git evidence to authorized paths with `files` (repeat `--file <path>` on the CLI). Omit paths only when all project changes and untracked names are safe to share. Without Git, omit both arguments and supply the explicit file list. For `arbiter`, name Arbitration Mode and include only the work-item and the challenge or choice. Never include secrets or conversation history.

Wait for the report in this turn. Never leave a review running in the background and end the turn. If interrupted, restore the main stage on continuation and check for the pending result before starting more work. Inspect the verdict or ruling. The builder fixes blocking findings, reverifies and repeats the review automatically. Only existing blockers and decision gates require user input. A failed lookup, timeout, cancellation or empty report stops the run. Never bypass a configured judge with self-review, a native Agent or another provider.

## Experimental: controlled Codex turns (external controllers only)

This is not a TUI command or an interactive fallback. Never resume an interactive host from inside a tool. An external controller can start `router codex-session` once from the project root. Send one authorized main stage per line on stdin, for example `{"stage":"product-spec-builder","task":"Inspect the approved brief."}`. Wait for one JSON report on stdout and check approvals before sending another line. Do not queue future stages. Close stdin to finish. Start with `--write` and include `"write":true` only for authorized writes. Release checks are read-only. Run judges separately.

The first turn creates a new Codex thread. Each subsequent turn resolves the stage configuration again and resumes only that process's own completed thread. No caller-supplied thread ID, model or provider switch is accepted. An error terminates the controller. If the controller exits or a report is missing, stop. Check for a running child and partial writes before retrying. A new controller starts a new thread. In the Codex TUI, use the `stage` tool instead.
