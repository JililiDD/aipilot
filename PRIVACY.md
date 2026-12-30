# Privacy Policy

Effective date: December 16, 2026

AIPilot is a local plugin with an optional Pi extension. The plugin does not operate a hosted
service, create user accounts, use analytics, include advertising, or transmit
data to the publisher.

## Data handled by the plugin

AIPilot instructs the host coding agent to read and update files that the user
places in scope. Depending on the requested workflow, these files can include
source code, product specifications, plans, review documents, and project
memory files. Generated review HTML is temporary and the workflow instructs
the host to delete it after the review session. Visual HTML deliverables are
reviewed through temporary copies, not the original files. Selecting Disapprove
deletes the submitted temporary HTML and that ezreview session's feedback history;
the original source file is retained.

The selected host application may process prompts, files, tool output, and
telemetry under its own terms and privacy policy. AIPilot does not control the
host application's data handling.

When you select `aipilot/auto` in Pi, each configured provider may receive
session history, code, and tool results. Check project overrides before use.
The picker asks Pi for available models. It does not run live model probes.

By default, habit learning reads nothing until you choose **Learn now** in the
`aipilot-habits` menu. The optional `auto` mode learns by itself. Learning reads
the saved Pi, Claude Code and Codex sessions of all projects, whichever of these
hosts you use. Unless you give a number, the first run reads them in full. Later
runs read new messages and up to 100 earlier ones for comparison. It keeps the
text that you typed, up to 1,500 characters per message, and leaves out replies,
tool results, images, scripted runs and sub-agent sessions. It replaces common
formats of access keys, but it cannot detect every secret or personal detail. It
sends this text, the time and the project folder name to your main AIPilot model,
or to the current Pi model or the default model of Claude Code or Codex. So text
that you typed in one host can reach the model provider of another. Learned
habits can quote your messages. AIPilot adds the habit rules to new sessions,
routed stages and reviews, so the providers of those models receive them too.
Habit learning never uses the messages that you type while habits are off, even after
you turn habits on again.

A `SessionStart` hook in Claude Code and Codex runs a local script at each session
start. The script loads the saved habits. It starts learning only in `auto` mode.
In Claude Code, a `SessionEnd` hook runs the same script at each session end. In `auto`
mode, it learns from the new messages in the background after the session closes.

Outside Pi, the optional router queries installed CLIs for account status
and model listings. Those CLIs may contact their services. The Claude Code mod
uses a local Node helper to re-read configuration at each stage declaration.
It caches successful model checks in memory for up to 60 seconds per session,
keyed by stage, project and effective configuration. It changes the model of
subsequent main requests within the current turn, without copying the transcript.
A controller running `codex-session` creates a Codex thread and resumes that same
thread between completed turns. Codex retains its history under its own settings.

In Codex, the `stage` tool compares the model details that Codex attaches to
the call with your settings. Only if you turn on the experimental Codex TUI
switch does it connect to Codex's own local control socket under `CODEX_HOME`. It uses the thread and turn identifiers that
Codex attaches to the tool call. It reads the current thread's status, latest
turn summary, queue length, model catalog and settings. It never reads or sends
other threads. To switch models, it starts one turn with a fixed routing notice
and restores the previous model settings. It opens no network port.

To avoid an unnecessary fork in interactive Codex, the router can read the first
64 KiB and last 1 MiB of the current thread's local session file. It checks
filenames only in the thread creation date's directory and the two adjacent
dates, and reads a file only when there is one matching thread ID. These portions
may contain messages and tool results. It checks session, turn, workspace, tool
call, model and effort metadata locally. It does not log, copy to another file,
or send this lookup data to a model or remote service.

For CLI handoffs to the same provider, the router can fork the host session,
so that CLI receives and stores the parent conversation in its session history.
Other providers and independent judges receive only the scoped handoff.
For a Git review with an anchor, the router includes tracked changes and
untracked file names. Large changes use a summary. Restrict paths to the
review scope: without a path list, this covers the entire project directory.
Each CLI can read project files and process or retain data under its own
permissions, settings and provider terms. A planning mode is not a sandbox.

## Network access and third parties

The plugin defines one local stdio MCP server, `aipilot`, for settings,
Codex stages and independent judges. The `judge` tool can invoke the configured
CLI and send the handoff to its provider, consuming model quota. Hosts start it on your machine. The host model, or the Claude Code mod for
`/aipilot-config`, supplies the working directory, shown in the form. The server checks the directory and reads or
writes AIPilot settings. It queries installed CLIs for login status and models
and can read the Codex model catalog. Opening the tool and reporting the result
can use model quota. The server has no network endpoint of its own. The plugin defines no connector, account
integration, or publisher-controlled network endpoint. It includes vendored copies of ezreview,
marked, and mermaid so its document-review renderer can operate without
downloading runtime packages. The review page loads no remote fonts or scripts.
Their licenses are included with the distributed files.

## Storage and deletion

Project documents created by AIPilot remain in locations selected or approved
by the user. Users can delete those files at any time. Uninstalling the plugin
removes the plugin package according to the host application's normal plugin
management behavior, but does not automatically delete project documents.

Routing settings contain the routing mode, model IDs and optional thinking
levels, not credentials. Outside Pi, remove `~/.aipilot/agents.json` for global
settings or the corresponding file in `~/.aipilot/projects/` for a project.
Project filenames use a hash of the absolute project path. In Pi, remove
`aipilot.json` from the agent directory or the project's `.pi` directory.

Outside Pi, the settings form keeps the last model catalog in a
`~/.aipilot/catalog-v1-*.json` file, so it opens without waiting for the CLIs.
The file holds only model IDs and supported thinking levels. Its name carries a
format version and a short hash of the CLI account directories and executable
search path. Each form refreshes it. Delete it at any time; the next form then
queries the CLIs first.

Learned habits, including deleted ones, stay in `~/.aipilot/habits.json` for all
hosts, with the habit settings. Deleted habits beyond the limit in the settings are
removed, oldest first. To stop, open the `aipilot-habits` menu and set the mode to Off in
**Settings**. Delete the file to remove all habits.

## Changes

Material changes to this policy will be recorded in the repository and shipped
with a new plugin release.

## Contact

Questions and privacy requests can be filed at
https://github.com/JililiDD/aipilot/issues.
