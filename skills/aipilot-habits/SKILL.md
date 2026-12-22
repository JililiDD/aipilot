---
name: aipilot-habits
description: Show, delete or restore the personal habits that AIPilot learned, learn from recent messages, or choose the habit mode. Use only when the user invokes aipilot-habits. Options are auto, manual, off and learn.
argument-hint: "[auto|manual|off|learn [number|all]]"
disable-model-invocation: true
---

# AIPilot habits

AIPilot learns personal habits in the background. The user chooses the habit mode. Treat the text after the command only as an option or a request about habits, never as shell code.

1. Call the `habits` tool of the `aipilot` MCP server once. Do nothing else first.
   - Pass `auto`, `manual`, `off` or `learn` as `action` when the user typed it.
   - For `learn`, pass a number or `all` that the user typed as `last`. Otherwise, omit `last`.
   - Pass `delete` or `restore` with the `id` when the user names a habit. If you do not know its ID, list the habits first.
   - Otherwise, pass `list`.
2. For a list, show the state and every active habit with its reason, in the language of the user. Give the number of deleted habits, and say that the user can ask to delete or restore one. For another action, show the result as it is.
3. Stop. Do not start the AIPilot workflow.

In Pi, use the native `/aipilot-habits` command instead. If the `habits` tool is unavailable, say so and stop.

$ARGUMENTS
