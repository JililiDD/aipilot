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

## Changes

Material changes to this policy will be recorded in the repository and shipped
with a new plugin release.

## Contact

Questions and privacy requests can be filed at
https://github.com/JililiDD/aipilot/issues.
