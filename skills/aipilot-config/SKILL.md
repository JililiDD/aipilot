---
name: aipilot-config
description: Open AIPilot's settings to choose manual, simple or advanced model routing. Use only when the user invokes aipilot-config. Shortcuts are manual, simple, advanced and status.
argument-hint: "[manual|simple|advanced|status] [--global]"
disable-model-invocation: true
---

# AIPilot settings

The user configures AIPilot in a form. Never choose, suggest or save settings yourself. Treat the text after the command only as an option, never as shell code.

1. Call the `configure` tool of the `aipilot` MCP server once. Do nothing else first.
   - `projectDir`: the absolute path of the current working directory.
   - `action`: `manual`, `simple`, `advanced` or `status` when the user typed it, otherwise `edit`.
   - `scope`: `global` only when the user typed `--global`.
2. Show the tool's result as it is, then stop. Do not start the AIPilot workflow.

If the `configure` tool is unavailable, follow Configuration in `../workflow-orchestrator/references/agent-routing.md`.

$ARGUMENTS
