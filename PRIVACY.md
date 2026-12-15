# Privacy Policy

Effective date: October 17, 2026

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
and model listings. Those CLIs may contact their services. The router sends
the stage handoff to the selected CLI. When the CLI belongs to the host's
provider, it also forks the host session, so that CLI receives and stores the
parent conversation in its own session history. Other providers receive only the
handoff.
Each CLI can read project files and process or retain data under its own
permissions, settings and provider terms. A planning mode is not a sandbox.

## Network access and third parties

The plugin defines one local stdio MCP server, `aipilot`, for the settings
form. Hosts start it on your machine. It reads and writes only AIPilot settings.
When the form opens, it queries installed CLIs for login status and models. It
has no network endpoint of its own. The plugin defines no connector, account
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

## Changes

Material changes to this policy will be recorded in the repository and shipped
with a new plugin release.

## Contact

Questions and privacy requests can be filed at
https://github.com/JililiDD/aipilot/issues.
