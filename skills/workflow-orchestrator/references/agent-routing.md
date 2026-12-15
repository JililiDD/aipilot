# Agent routing outside Pi

Use the installed `workflow-orchestrator` directory, never a project copy. Here, `router` means `node <workflow-orchestrator>/scripts/aipilot-config.ts`. Run it from the project root with Node 22.18 or newer. Do not download Pi, install a CLI or read credential files.

## Configuration

Configuration does not start a workflow or change its approvals. In Pi, use the native `/aipilot-config` command instead.

The user chooses settings. If the `configure` tool of the `aipilot` MCP server is available, follow `../../aipilot-config/SKILL.md` and stop. Otherwise use the steps below.

For an exact `simple`, `advanced` or `status` shortcut, run `router simple`, `router advanced` or `router status` and show the result. Do not run discovery. A switch changes only the routing mode. Prefix a switch with `--global` only for an explicit global request.

With no shortcut, use the host's picker or numbered choices in chat. Do not pass user prose to the shell.

1. Run `router models`. Show the current routing mode and main agent. Offer **Simple** (one main agent) and **Advanced** (per-stage overrides).
2. Offer **Project** (default) or **Global**. A project setting overrides its global counterpart.
3. Offer the current host or a main CLI. Group the returned models by CLI. Offer only listed IDs and thinking levels. An empty list still permits the current host.
4. In Advanced, show each returned role except `default`. Offer **Inherit**, **Keep** or a listed model. Do not require a choice for every role.
5. Preview the changes. Explain that selected CLIs receive task details and may access project files. Offer **Save** or **Cancel**. Write nothing on cancellation.
6. Save once with `router [--global] simple|advanced [role=agent/model@effort ...]`. Use only validated role names, model IDs and effort values. Omit `@effort` for the CLI default. Use `default` for the main agent. Use `role=inherit` to remove an override. Omit unchanged settings. Use `router inherit` to remove only a project's mode override.
7. Report the effective configuration. If a model is unavailable, report that instead of guessing a replacement.

## Stage handoff

Skip this section in Pi and inside a routed CLI (`AIPILOT_ROUTED_STAGE=1`). The outer host owns questions, confirmations and stage transitions. Run `router status` before each authorized handoff, including the orchestrator's own work and both judges. Do not confuse routing mode with the workflow's execution mode.

- If the role inherits, use the main assignment. **Current host** means run the normal workflow here, including independent code review and arbitration.
- If the role selects a CLI, tell the user which CLI and model will receive the task. Respect the host's tool permissions. A route never grants permission to write, delegate, commit or transmit restricted data.
- Run `router run <role> <agent/model>` with a bounded handoff on standard input. Use a quoted here-document or equivalent safe input. Never interpolate task content into a shell command. Append `--write` only for explicitly authorized stage writes. Never pass it to a judge or release check. In Claude Code, append `--session <uuid>` with the session ID from the orchestrator skill.
- Context follows the provider. Examples of one provider are Claude Code to Claude and Codex to Codex. When a main stage stays with the host's provider, the router forks the host session. The stage model inherits the full conversation. A different provider, a judge or an unavailable session ID gets a document handoff. The report's first line names the context used. Never retry under another context to work around a failure.
- Include the request, approved scope, documents root, work-item, execution mode, granularity, decisions and verification evidence needed for this step, even for a fork. Do not paste secrets or conversation history. Give judges only their prescribed inputs. For an arbiter, name Arbitration Mode.
- Transfer the main role to one CLI at a time. Do not edit concurrently. Inspect the report, changes and evidence before continuing. Relay questions to the user and include their answers in the next handoff. Run judge requests separately. Never treat a successful process exit as verification or approval.
- On an unavailable model, a failed command or an empty report, stop. Check for partial writes before retrying. Do not retry under another provider.
