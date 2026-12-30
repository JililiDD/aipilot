---
name: aipilot-habits
description: Open the menu of the personal habits that AIPilot learned, to view, delete or restore habits, learn from recent messages, or change the habit settings. Use only when the user invokes aipilot-habits.
disable-model-invocation: true
---

# AIPilot habits

The user manages the habits in a menu. Never choose, delete or learn for the user. The command has no options, so ignore any text after it.

1. Call the `habits` tool of the `aipilot` MCP server once, without arguments. Do nothing else first.
2. Show the tool's result as it is, including its tables, then stop. Do not start the AIPilot workflow.

In Pi, use the native `/aipilot-habits` command instead. If the `habits` tool is unavailable, say so and stop.
