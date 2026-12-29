# Document System Specification

This plugin reference is the single authority on the document system and workflow constitution. It lives only in the plugin. Never copy it into a project. A legacy project-local `document-system-spec.md` is non-authoritative and ignored. The user decides whether to remove it. Changes to this spec are plugin-source changes and require an explicit user request.

## 1. Three Layers

The document system has three layers:

- State documents describe what the product is now.
- Change documents (work-items) carry one bounded change from requirement to merge-back.
- `CHANGELOG.md` is the append-only history of pointers.

While a change is in flight, it never edits the state documents, except memory (§2). Merge-back (§6) does that. A baseline pass (`dev-plan-builder` Architecture Baseline Mode) is not part of a change. It writes `architecture.md` as the system is before the change. A quick change (`workflow-orchestrator` `references/quick-lane.md`) has no work-item. It may rewrite a hardcoded literal in a spec in place and append one `[quick]` line to `CHANGELOG.md`.

## 2. Document Responsibilities

| Document | Layer | Purpose | Written by |
|---|---|---|---|
| `product-spec.md` | State | What the product does now | `product-spec-builder` (new product / core re-scoping); `workflow-orchestrator` (merge-back); `dev-builder` (quick-change literal updates, or `workflow-orchestrator` for external roots) |
| `design-spec.md` | State | How it looks and interacts | `design-spec-builder` (0-to-1 Mode); `workflow-orchestrator` (merge-back of Design sections); `dev-builder` (quick-change literal updates, or `workflow-orchestrator` for external roots) |
| `architecture.md` | State | How the system is built: its elements and their relationships, as architecture views (§7) | `dev-plan-builder` (Roadmap Mode for a new product; Architecture Baseline Mode); `workflow-orchestrator` (merge-back of Architecture subsections) |
| `dev-phase-plan.md` | State | Phase map only: order, dependencies, risks, and testing and code review strategy. It holds no stories or tasks. | `dev-plan-builder` Roadmap Mode. Phase pointers are backfilled as phases start and reach `merged`. |
| `memory/decisions.md` | State | Choices that bind future work-items and that no other state document states ("Redis for caching" yes; "this button is red" no). Entry heading: `## YYYY-MM-DD <title>`. | The stage that made the choice: `product-spec-builder`, `design-spec-builder`, `dev-plan-builder`, `dev-builder`; `note-keeper` |
| `memory/lessons.md` | State | Discovered constraints that bind future work ("vendor API rate-limits at 10/s"). Same entry heading. A new entry replaces an old one only when the world changes. The new entry says what changed. | Whoever discovers the constraint: `dev-plan-builder`, `dev-builder`; `note-keeper`. Read-only skills (`code-reviewer`, `release-builder`) note findings for the builder to record. |
| `memory/agent-guideline.md` | State | Project-specific workflow overrides. It never holds plugin-wide defaults. | User; `note-keeper` |
| `memory/archive.md` | History | Memory entries that left the three files above, each with its date and reason. It is never guidance. | Every skill that writes memory; `workflow-orchestrator` (merge-back) |
| `work-items/*.md` | Change | One bounded change, full lifecycle | Five sections, one owner each (§3) |
| `work-items/merged/` | Change archive | Merged work-items. They are the detailed history. | `workflow-orchestrator` (merge-back) |
| `CHANGELOG.md` | History | One line per merge-back (timestamp, summary, work-item filename). One `[quick]` line per quick change (below). One marker per confirmed release (below). | `workflow-orchestrator` (merge-back, or external quick-change lines); `dev-builder` (`[quick]` lines); `release-builder` (marker line only) |
| `BACKLOG.md` | Pre-requirement | Deferred ideas. They are not requirements until `product-spec-builder` promotes them. | Any stage, with the user's explicit confirmation |
| `design-assets/` | Design evidence | Direction-exploration artifacts referenced by the Design Spec or a Design section | `design-spec-builder` |

**Quick-change line**: `<timestamp> [quick] <summary>` (plus `(<spec> <version>)` when a spec literal changed). Example: `2026-12-24T13:15:00 [quick] Align the settings title left (design-spec 1.6).` If several specs changed, separate them with commas, such as `(design-spec 1.6, product-spec 2.3)`.

**Release marker**: use `RELEASE <version or channel> — <timestamp>` for a full release. For a partial release, add `; pending=["<filename>"]` on the same line. The JSON array lists every unshipped work-item from the eligible set, once by filename. Omit the suffix when none remain. Only merge-back and `[quick]` lines count as new work, never filenames inside a marker. `[quick]` lines belong to the next release and never enter `pending`.

**Spec content** (`product-spec.md` and `design-spec.md`): state each rule once, as it is now.

- Write each checkable behavior as a criterion and nowhere else. The body holds the rest: purpose, concepts, the order of a flow, data meanings, and values such as colors and spacing. The body and the criteria may cite each other, but never restate each other.
- State a rule that several features share once, for its whole scope. A feature states only its exception.
- Leave out one-time checks, such as a migration run, a test task, or proof that removed behavior is gone. They stay in the work-item.
- Leave out history, such as retired items and notes on what changed.

**Active memory** is `decisions.md`, `lessons.md`, and `agent-guideline.md`. It holds only what is still in force and what no other state document states. These files are small by design: every skill reads the whole file when it is present. An entry that an older version tagged as superseded is not in force.

Do not read `memory/archive.md` by default. Read it only to trace why something was decided, or before you adopt a rejected or replaced approach again.

**Memory upkeep** (every skill that writes memory): before each write, find the active entries on the same matter, in all three files. Compare them with the new entry, and handle the case that applies:

- **No such entry, or both can hold and add to each other**: write the new entry.
- **Same content**: do not write.
- **The new entry replaces all of an old one**: archive the old entry, and write the new one.
- **The new entry replaces a part of an old one**: archive the old entry, but keep its still-valid part active. Write the new entry.
- **They contradict, and it is unclear which one holds**: change no memory file, and ask the user. Under a Goal Wrap, do not ask. List both statements in the final report.

Before you write a new entry, also search `memory/archive.md` for the same matter. Do not read the whole file for this. If an archived entry covers the matter, the new entry names that entry as its source.

**Work-item line**: when a stage writes an entry for a work-item, put `Work-item: <filename>` on the line below the entry heading. Use the filename only, as in `CHANGELOG.md`. An entry from outside a work-item has no such line.

**Archive an entry** in this order, so that an interruption can leave a duplicate but never a loss:

1. Append the full original text, unchanged, to `memory/archive.md`. If the archive already holds a copy with exactly this text, do not add a second one.
2. Below the text, write `Archived: YYYY-MM-DD, from <file>. Reason: <what replaced or ended it, or which document and ID now states it>.` If this line already follows the copy, do not write it again.
3. Only after that write succeeds, change the active file. Add the new entry, if there is one. Then remove the old entry, or cut it to the part that stays.

Never move an archived entry back. To revive one, write a new entry that names the archived entry as its source.

**Memory lifecycle is lazy.** A reader treats a missing directory or file as an empty memory category. Reading never creates either one. The skill recording the first entry creates `memory/` and the target file. The new file holds `# Decisions`, `# Lessons`, or `# Memory Archive`, and its first entry. `note-keeper` owns the structure of `agent-guideline.md`.

**Work-item directories are invariant infrastructure**: before an authorized creation or move, ensure that `work-items/` and `work-items/merged/` exist. Repair a missing directory. Never treat it as a missing project decision.

## 3. Work-Item Convention

**One file per work-item.** The top level of `docs/aipilot/work-items/` holds the active items. Several items may be active at once. `work-items/merged/` holds the done items.

**The directory is the source of truth for status**. The frontmatter `status` is a redundant check. A mismatch between the two signals an interrupted merge-back (§6).

**Target resolution** (how any skill finds the work-item it operates on):

1. If the orchestrator named the work-item, use it.
2. If the conversation identifies it unambiguously (created this session, or the user named its slug), use it.
3. Otherwise, list the active items:
   - If one item is a plausible candidate, state it and get the user's confirmation in one line before writing.
   - If several items are plausible, ask which one.
4. To derive a new item from a confirmed master spec or roadmap, follow §4. Otherwise, if no active item is plausible, route to `product-spec-builder`.

Never write into a work-item without one of these resolutions. Writing into the wrong change's file is the costliest mistake in this system.

**Other active items**: when the work has a target, read only the frontmatter and the Summary of each other active item. If a rule needs more, search for the matching lines only, such as `- [ ]`, `review`, `Completion`, or an ID. Never print a section or the rest of the file, not even to check for an overlap. Only an item whose interrupted merge-back you finish (§6) becomes a target itself.

**Finished but not merged**: an active item can have tasks in its Plan and none of them open. If it is not the target and §6 Self-healing does not cover it, remind the user in the reply. Say in one line that the user can finish its merge-back or abandon it. Ticked tasks do not prove a passing review or verification. Never start its merge-back or abandon it without the user's answer.

**Filename**: `YYYY-MM-DD-HHMM-slug.md` (local time at creation, for example `2026-07-02-1432-cancel-running-jobs.md`). Never rename it. Never use auto-incremented numbers.

**Metadata head (YAML frontmatter)**:

```yaml
---
created: 2026-07-02 14:32
scope: New Feature        # New Product / New Feature / MVP Gap / Existing Change / Bug Fix / Refactor
status: active            # active → merged (changed when the file moves)
phase: 2                  # only on phase-derived work-items
---
```

**Five sections, one owner each.** Create the file with this skeleton, so that later skills write into fixed headings. If the change has no UI surface, leave out the Design heading:

```markdown
## Quick Overview     <- product-spec-builder (dev-plan-builder on phase-derived items)
## Requirement        <- product-spec-builder (dev-plan-builder on phase-derived items)
## Design             <- design-spec-builder (only with a UI surface; see Design section)
## Plan               <- dev-plan-builder
## Execution Record   <- dev-builder (Build/Diagnosis Modes)
```

Each skill writes only its own section and reads all of them. If an upstream section is missing or not buildable, route to its owner. Never fill it in yourself.

**Design section**: a work-item with a UI surface always has a Design section, whether standalone or phase-derived. A change without a UI surface has no Design section. That is not a missing section.

- Check three conditions: `design-spec.md` covers every affected screen, the change alters nothing in it, and the Requirement has no `[design]` deferred choices. When all three hold, `dev-plan-builder` writes a reference-only Design section. That section names the design source and the `D-n` that apply, with their source IDs. Plans and code reviews cite these `D-n` like any other Design criterion.
- Otherwise, `design-spec-builder` writes the Design section before breakdown.

**Phase-derived items**: `dev-plan-builder` derives one work-item for each phase of the roadmap (§4). Its sources are `product-spec.md` for the requirement and `design-spec.md` for the design. After an escalation, its sources are the first phase's deferred lists (`dev-plan-builder` Valves). `dev-plan-builder` writes the Quick Overview and Requirement from these sources. It never invents content. For a phase with a UI surface, apply the Design section rule above, using the phase's design source.

- **Quick Overview**: the section holds these parts:
  - a `> **Summary:**` of 1–2 sentences;
  - a visual flow sized to the change, drawn per §7 Diagrams:
    - Before vs After tracks for changes, as two subgraphs;
    - one proposed pipeline for new features;
    - a layered board for spikes;
    - none for one-line fixes;
  - a Before/After or capability/scope table;
  - a milestone summary, only for work with distinct stages or releases.
- **Requirement**: the context, the scope with its product non-goals, the behavior or bug symptom, and the Acceptance Criteria. Assumptions, Open Questions, Deferred Choices, and the **Impact on Product-Spec** merge map appear only when they have content. `product-spec-builder` defines the subsections.
- **Design** (only with a UI surface): design deltas, Design Acceptance Criteria, and the **Impact on Design-Spec** merge map. When the rule above applies, it is a reference-only Design section instead. In-flight design decisions live here, not in `design-spec.md`.
- **Plan**: approach decisions, stories and tasks with verification, execution granularity, reuse notes, and implementation non-goals. It references acceptance criteria from Requirement and Design. It never invents them. A Plan may also hold an Architecture subsection. `dev-plan-builder`'s `planning-rules.md` defines when. If a change introduces a new page or screen, its first story is **Story 0**. Story 0 is a visual-direction smoke. `dev-plan-builder`'s `planning-rules.md` defines its markers.
- **Execution Record**: what was actually done, with evidence, reviews, and remaining risks. `dev-builder` also records the `code-reviewer` results here. `dev-builder`'s Execution Record Format defines the entries.

Plans use one vocabulary: **Phase → User Story** (user-visible) **or Task Group** (invisible work) **→ Task**. Every task carries its own verification.

## 4. Routing: Phase Map or Direct

A phase map exists only when the change contains a **verification dependency**. A verification dependency means that part A must be built and verified before part B can meaningfully start. "Big" is not the criterion. `dev-plan-builder` makes this decision and states it (`planning-rules.md`). Each phase maps 1:1 to a work-item.

Without such a dependency, use one work-item. For a confirmed master spec without a work-item, `dev-plan-builder` derives that item directly. Use the same section owners and traceability rules as for phase-derived items (§3). Omit the phase metadata and roadmap.

## 5. Execution Granularity

The Plan records how far `dev-builder` goes before it stops to report. The Plan records this granularity together with its `Commit policy`. The granularity is one of these:

- the whole work-item;
- per user story/task group;
- per task.

Granularity changes *reporting stops*, never rigor: `dev-builder` verifies every task at every level. Code reviews are machine gates, not user stops. `dev-builder`'s Review Cadence defines them.

In a project without a repository, `dev-builder` cannot commit. Nobody asks for the commit policy there, and the Plan records `Commit policy: manual`.

## 6. Merge-back

After the final code review passes and `dev-builder` records Completion, `workflow-orchestrator` performs merge-back. Merge-back is one uninterrupted bookkeeping step inside the build–review loop. It needs no extra user confirmation. `workflow-orchestrator` does these steps:

1. If the Requirement has an **Impact on Product-Spec** map, apply it to update `product-spec.md`. Write only the state-level outcome, with no interview detail. Without the map, leave `product-spec.md` unchanged in this step.
2. If the Design section has deltas, apply them by its **Impact on Design-Spec** map to update `design-spec.md`.
3. If the Plan has an Architecture subsection, apply its **Impact on Architecture** map to update `architecture.md`.
4. Run the consistency check below. Then append one line to `CHANGELOG.md`: the timestamp, a one-sentence summary, and the work-item **filename only**. In the summary, write out every removed ID, such as `AC-7, AC-8`, never a range. If a criterion entered under another number, name both numbers. Never write a directory path, because the file is about to move. Then set the version lines (below).
5. Do the memory cleanup below.
6. Ensure that `work-items/merged/` exists. Set the frontmatter to `status: merged`, and move the file there.
7. For a phase work-item, update the phase status in `dev-phase-plan.md`.
8. If the Plan's `Commit policy` is `branch` or `auto`, commit merge-back on the work-item's branch. The commit holds the Completion entry, the changes of steps 1–7, and the moved work-item. Its message names the work-item slug and "merge-back". Do not commit under `manual` or without a repository. Do not commit when the documents root is outside the project's repository.

**Impact map entries** (both specs): the map's writer searches the whole spec for what the change makes false. This includes the overview, Out of Scope, and Assumptions. Each entry has one of these forms. For text without an ID, name the statement instead:

- `Add <ID> to <section>`;
- `Rewrite <ID> in <section>: <old behavior> → <new behavior>`;
- `Remove <ID> from <section>: <old behavior>`.

A work-item criterion or design delta without an entry stays in the work-item, unless the consistency check below needs it for a fix. If another active work-item's map names the same ID, say so in the stage report.

**Applying an entry**: change only content that this change affects, and follow Spec content (§2).

- **Rewrite** the existing text in place, and keep its ID. Never add a second item that overrides it. If the body also states the rule, keep only the criterion.
- **Remove** the text and its ID. Leave no retired item behind.
- If the spec already holds the entry's result, even under another number, skip the entry.
- If the spec holds neither the old nor the new behavior, another change came in between. If both changes can hold, apply only this change's part. Otherwise, stop and ask the user which one stands.
- If an added ID already names a different criterion, enter the new one under the next unused number (§7).
- If an older map names only sections, or Design deltas have no map, first derive the entries from the work-item.

**Consistency check**: do these steps, whatever the maps name:

1. Search `product-spec.md`, `design-spec.md`, and `architecture.md` for statements that this change makes false. Include citations of removed IDs and the map gaps that the final code review noted.
2. Run `check-ids.js` (§7) to find duplicate IDs.
3. Search the other active work-items for each ID that this merge-back rewrote or removed.

If the work-item clearly settles a contradiction, fix it by the rules above. Otherwise, leave the text, continue, and report both statements to the user. Report unrelated old problems and affected active work-items, but never edit them.

**Memory cleanup**: check each active memory entry whose `Work-item:` line (§2) names this work-item, and each older one that its change affects. An entry without that line counts as an older one. Compare it with the updated state documents:

- The state documents state its conclusion and all its constraints, or none of it holds any longer: archive it (§2).
- Only a part still holds and is not stated there: archive it, but keep that part active.
- All of it still holds and is not stated there: leave it alone.

Also archive, without asking, each entry already tagged as fully superseded. In `agent-guideline.md`, archive each rule under `## Superseded Overrides`, and then remove that heading.

At merge-back, never archive any other entry on your own. If one looks fully stated in the state documents, list it in the stage report. Ask the user once which of the listed entries to archive, but do not hold up merge-back for the answer. Under a Goal Wrap, do not ask. List the entries in the final report instead. Add the line `Kept: YYYY-MM-DD` to each entry that the user keeps, and never list it again.

Name every entry that moved on one line of the stage report, never as a list.

**Version line**: each spec that this merge-back changed gets a new version, if it has a version line. Changes from before an interruption count too. The old number is the version line or the highest number that an earlier `CHANGELOG.md` line names for this spec, whichever is higher. The new number is the old one with its last part raised by one.

First, name the new number in the `CHANGELOG.md` line, such as `product-spec 1.61`. Only then, set the version line to that number and the date of the `CHANGELOG.md` line. Remove any other text from the version line.

If the `CHANGELOG.md` line already exists when you resume, set the version line to the number that it names. Do not raise it again. If it names none, leave the version line unchanged.

If a work-item is still in the top level, its merge-back is unfinished. Until then, the work-item is the authoritative source for its change. The state documents lag behind it by design. This lag is never a staleness defect.

**Self-healing**: before routing, check for interrupted merge-back by exact work-item filename. In read-only scope (§7), report gaps without repairing them. Check these cases:

- In the top level of `work-items/`, check for a passed final code review with or without a matching `CHANGELOG.md` entry. A merge-back line or `status: merged` on a top-level item also signals an interruption.
- After the move, check `work-items/merged/` against phase pointers not yet marked `merged`. For in-repo documents, check staged, unstaged and untracked work-item moves for a missing step 8, even without a phase.

Require a passing final review of the current work and its Completion entry. A story review alone never qualifies. If evidence is missing or conflicting, report the gap and stop before writing. This includes duplicate `CHANGELOG.md` lines or copies in both directories.

Before recovery, verify the applicable steps against the current documents. For step 8, first check whether the recorded policy and repository allow a commit. If so, verify the work branch, git history and pending diff. If the branch, changes or authority are uncertain, stop and report them. Never repeat a commit or include unrelated changes.

Resume only unfinished steps, in order. The memory cleanup leaves no mark when it ends, so check it again. Apply only missing deltas from the impact maps, as Applying an entry says. If later edits conflict, stop rather than overwrite them. Never append a second merge-back line or overwrite a merged item. For step 7, update only the matching phase.

## 7. Shared Conventions

- **Writing (all project documents)**: write every project document in English, whatever the conversation language. Chat with the user stays in their language. Keep it short and clear, with no padding, by this condensed ASD-STE100:
  1. One idea per sentence: at most 20 words in a step, 25 in a description. Write a second idea as a new sentence, not as a dash or parenthesis clause. A template field label, such as `— Verify:` or `Done when:`, starts a new sentence.
  2. Cut padding, not meaning:
     - Keep the subject, the verb, and the articles of every sentence. Never drop words to meet a word limit.
     - If a sentence is too long, split it. Keep every condition, number, scope limit, and exception.
     - Keep the strength of every claim. "May" stays "may", and a hedge never becomes a fact.
     - When you rewrite or summarize text, add no fact that the original does not state.
  3. Use active voice. Write steps as commands, one action each.
  4. Put a condition before its action: "If <condition>, <action>."
  5. One term, one meaning: once a document names a thing, use that name every time, and never use it for anything else.
  6. At most three nouns in a row. Rewrite a longer cluster with a verb or "of".
  7. Use a vertical list for three or more items, steps, or options.
  8. One topic per paragraph, at most six sentences. Open each section with its conclusion; a metadata line, such as the version stamp, may come before it.
  9. Acceptance criteria (`AC-n`, `D-n`): one trigger and one result each, as "When <trigger>, the system shall <result>" (EARS). Use these other EARS forms where they fit:
     - "While <state>, …";
     - "If <unwanted event>, then …";
     - for a check with no trigger, "The system shall <result>".

  Depth scales with the complexity of the change. Do not repeat anything across sections. Omit untouched template sections. Code, commands, and quoted output are exempt from these rules. Comments and commit messages are not exempt. `engineering-rules.md` Code text covers them.

  After you write or change a project document, run `node <workflow-orchestrator>/scripts/check-writing.js <doc.md>`. `<workflow-orchestrator>` is the `workflow-orchestrator` skill directory. The check reports each sentence over its word limit, and each `AC-n` or `D-n` outside the EARS forms. Fix each reported line that you wrote or changed, and run the check again. At merge-back, fix only the sentences that this change writes, and leave the rest of the line. If a reported line is quoted text, keep it and name it in the stage report.
- **Diagrams (all project documents)**: draw every diagram as a Mermaid flowchart, never as ASCII art. In the Quick Overview, every code block is a Mermaid block. The review page draws Mermaid. Write only this safe subset, which parses everywhere and stays readable:
  - every diagram starts with `flowchart TD`, so that long code names stack top-down;
  - subgraphs, such as Before and After tracks, stack top-down too. Each `subgraph ID["title"]` has `direction TB` as its first line and closes with `end`. Subgraphs do not nest;
  - one line after the last subgraph orders the subgraphs, for example `BEFORE ~~~ AFTER`. Without it, Mermaid may draw After first;
  - each other line holds one statement. Nodes are `ID["label"]` or `ID{"label"}`, and links are `-->` or `-->|"label"|`. Links join nodes, never subgraphs;
  - a node ID starts with a letter and holds only letters, digits, and `_`. It is never a Mermaid keyword, such as `end`;
  - every label is in double quotes. It holds no `"`, `<`, `>`, `|`, or backtick. Write `List<T>` as `List of T`.

  After you write or change a diagram, run `node <workflow-orchestrator>/scripts/check-mermaid.js <doc.md>`. `<workflow-orchestrator>` is the `workflow-orchestrator` skill directory. Fix every reported line, and run the check again until it passes.
- **Architecture views (all project documents)**: these rules cover the diagrams in `architecture.md` and in a Plan's Architecture subsection. They add to the Diagrams rules. They do not cover the Quick Overview.
  1. Each diagram shows one view: Container or Component. The heading above it names the view, such as `Container View` or `Component View: order-api`. A split view adds its part to the heading, such as `Container View: billing`.
  2. If a diagram is hard to read, split it into several diagrams. Split it by business area, bounded context, or use case. Show the inside of one element in a Component view. Keep each link label short, and move details into the text below the diagram.
  3. Write each node label as `<Type>: <name> (<technology>)`. Omit the technology when it is not chosen yet.
  4. Choose the type by the element's role, not by its vendor or its host. Use a core type when one fits. Never use a synonym of a core type, such as `Database` for `Data store`. The core types, with their groups in parentheses, are:
     - `Person` (External): a human user or role.
     - `Service` (Compute): code that the team builds and runs continuously, such as an API, a web app, or a worker.
     - `Batch job` (Compute): code that the team builds, which starts, processes data, and ends.
     - `Function` (Compute): a serverless function that the team builds.
     - `Component` (Compute): a part of one element's code, such as a module or a layer. Only a Component view uses it.
     - `Data store` (Storage): a database or a search index for structured records.
     - `Object storage` (Storage): storage for files and blobs.
     - `Cache` (Storage): an in-memory store for fast reads.
     - `Queue` (Messaging): a message channel, such as a queue, a topic, or a stream.
     - `External system` (External): a system that the team does not build or provision. A single store, queue, or cache that another team provisions takes its role type instead.
  5. If no core type fits, declare a new type before you use it. Declare it in the Element Types table of the same document, or of `architecture.md`. The table has the columns `Type`, `Group`, and `Definition`. The group is a core group or a new group. A new group takes the next free color on the review page.
  6. Name the provider in the technology, such as `AWS SQS`, `GCP Pub/Sub`, or `RabbitMQ`. Use the name that the code or the infrastructure code uses. Use the same name in every view and every document.
  7. Draw one subgraph for each system that the team builds, titled `System: <name>`. It holds every element that the team builds or provisions for that system. `Person` and `External system` elements stay outside it. So does an element that another team provisions. In a Component view, the subgraph is the opened element, titled with that element's node label.
  8. Each link reads as a sentence: `<source> <label> <target>`. The source is the element that performs the action. The label is a verb phrase, such as `saves fetched data`. A protocol may follow in parentheses, such as `(HTTPS)` or `(async)`.
  9. A shared library that is not deployed alone is not an element of a Container view. It is part of each element that uses it. Show it only in a Component view, as a `Component`.

  `check-mermaid.js` also checks the view headings, the node types, the subgraph titles, and the link labels of these diagrams.
- **IDs**: numbered itemized lists use `- **<ID> (Concept Anchor):** ...` with sequential IDs. Scope lists and Plan Non-Goals use plain bullets without IDs. The ID prefixes are:
  - `AC-n`: requirement acceptance criteria. Older documents number them `R-n`, and those IDs stay valid. An older document keeps `R-n` for its new criteria too;
  - `D-n`: design acceptance criteria;
  - `A-n`: assumptions;
  - `Q-n`: open questions, followed by `[risk: blocks implementation / risks rework / cosmetic]`;
  - `NG-n`: non-goals in older documents, including Plan implementation exclusions and Requirement product exclusions. Preserve existing IDs, but do not assign new ones;
  - `EC-n`: edge cases, only in older documents. A new document writes each edge case as an acceptance criterion.

  Preserve existing IDs during revisions, and never renumber an item already referenced downstream. For a new item, assign the next unused number. Never reuse the ID of a removed item.

  A work-item criterion that comes from or changes an existing criterion keeps its ID. Before you write new criteria, run `node <workflow-orchestrator>/scripts/check-ids.js <documents root>`. It prints the next unused numbers. It counts the IDs in every Markdown file there, so an ID that only a merged work-item or `CHANGELOG.md` still names stays used. It also reports each ID that a spec defines twice. One exception applies: if a work-item's criteria have no spec to enter, number them from 1.
- **File naming**: ecosystem files keep their conventional capitals (`CHANGELOG.md`, `BACKLOG.md`, `AGENTS.md`, `README.md`). All other names are lowercase kebab-case, including state documents, directories, and work-items.
- **Reading is idempotent**: Required Reading applies even on direct calls, in clean contexts and under a Goal Wrap. Reuse a read only while the complete, current text required for this step remains in this agent's own context. A summary, path or prior read receipt does not count. After compaction or a change, reload missing or stale inputs from permitted sources before relying on them. Explicit path checks still apply.

  If required plugin rules are unavailable, a judge reports the gap to the main agent without a verdict or ruling. Treat this as an unavailable clean-context result. The main agent can use the role's fallback only with the required rules. If it cannot load them, report the gap and stop before any dependent decision, write or verdict.
- **Write authority (all skills)**: the request, role and host permissions must all allow each write. A status query is read-only. In read-only scope, inspect only permitted inputs and reply without side effects. Report missing state or pending repairs instead of initializing, repairing, recording memory or committing. This takes precedence over startup, recovery and automatic routing, including direct skill calls and Goal Wraps.
- **Document root resolution**: every `docs/aipilot/` path in this specification and in all skills means the resolved documents root. Resolve the documents root in this order:
  1. a `Documents root:` line under an `## AIPilot` heading in the project-root `AGENTS.md`;
  2. else, `docs/aipilot/` in the project.

  Read `AGENTS.md` explicitly by path. Never rely on the runtime's auto-loaded context for the pointer. Never search `CLAUDE.md` or other runtime files for it. The `workflow-orchestrator` cold start writes the pointer. If neither the pointer nor `docs/aipilot/` exists, check write authority. In read-only scope, report the missing root. With write authority, route to cold start.
- **Ask before acting (all skills)**: when material uncertainty exists about scope, behavior, data, risk tolerance, or direction, ask first. Then **wait for the answers before creating documents, writing content, or changing code**. A later summary of open questions is not asking, and neither is asking the user, after the work exists, to confirm a decision you made. Which decisions need the user is your judgment: ask those before writing. For example, a class name rarely needs the user; one that clashes with an existing name may.

  Settle the other decisions yourself as recorded assumptions. Do not ask for confirmation of them afterwards. Unresolved items become Open Questions only when the user explicitly declines or defers them.

  This rule holds on every path, including fast tracks, except a Goal Wrap, which asks nothing once it starts. In a Goal Wrap, every unknown, whether about the requirement, design, plan, or implementation, takes its recommended option. The run infers that option from the code, documents, and existing style. Each such unknown is recorded as an assumption (`A-n`), and is listed in the run's final report.
- **Routing (all skills)**: "route to X" hands the work to X in the same run. X may have to change a Requirement, Design, or Plan that the user confirmed. Before it does, report why and wait for the user's confirmation, whatever the route's wording and under a Goal Wrap too. Content that a Goal Wrap inferred is not user-confirmed: a route that changes only such content continues, even where it says "and stop". X then settles the gap per Ask before acting. One exception applies: under a Goal Wrap, an Approach Challenge ruling may change an approach choice in a user-confirmed Plan without a stop.
- **UI requests (all skills)**: the user is often not a UI or UX designer. Check each request about screens, components, or interactions against established conventions. These are the conventions of the project's platform and component library. Turn a vague request into concrete options that fit those conventions. When a request breaks a convention, do these steps:
  1. Name the convention and what it costs end users.
  2. Recommend the conventional option first.
  3. Follow the request only if the user still chooses it.
  4. If you follow it, record it as a deliberate deviation with its reason.

  A request below WCAG 2.2 AA needs the user's explicit acceptance of the risk. Under a Goal Wrap, follow the convention and list each overridden request in the final report.
- **Engineering rules (skills that plan, write, or review code)**: `engineering-rules.md` sits next to this file. It holds Code naming, Code text, Code layout, Code design, and Test design. It is part of this constitution, so the same change rule applies to it. `dev-plan-builder`, `dev-builder`, and `code-reviewer` read it.
- **Project preferences (all skills)**: when the user states a lasting project-specific preference for how AIPilot works, invoke `note-keeper`, a capture reflex rather than a stage. Then continue the current work.
- **Personal habits (all skills)**: the host can supply a `personal_habits` section or list, which AIPilot learned from the user's earlier messages. If none is in context, skip this rule. Follow each habit where it applies, in this order of priority:
  1. the current request;
  2. the project's rules and documents;
  3. personal habits;
  4. the defaults of this plugin, such as Code naming, Code text, and Code layout.

  A habit never authorizes an action. It never weakens security, correctness, tests, evidence, or a confirmation gate. In a code review, code that follows a habit is not a finding against a plugin default. Do not copy a habit into a project document.
- **Question format (all skills)**: every question is multiple choice with a free-form escape. Use the runtime's native option picker when it has one. Otherwise, use lettered options in chat. Offer 2–4 options, each with a brief explanation. Put the recommended option first and label it.

  A factual question is about what is true, not about what to choose. A factual question lists the likely answers without a recommendation. It is asked only when the code, documents, or logs cannot answer it. For high-risk decisions (behavior, data, contracts, scope, trust, core taste), the recommendation is only a soft default. The explanation exposes the trade-off.
- **Timestamps** in CHANGELOG entries: `YYYY-MM-DDTHH:MM:SS` local time.

## 8. Stage Boundary Review Gate

This section is the single authority for the order of browser review and confirmation at stage boundaries. Skills and runtime references point here and never restate it. The roles are:

- stage skills report completion facts;
- the workflow orchestrator runs the gate;
- `review-runtime.md` owns only the browser mechanism, once the user selects it.

At a stage boundary that requires explicit user confirmation:

1. Finish the stage first: every question it needs is asked and answered, and the deliverable is written. If the user still has to make a decision, ask now (§7). Never fold it into the review offer. Then update the deliverable with the answer before any step below. Then report these items, as chat text before any question:
   - the stage's deliverable;
   - its highest-risk decisions;
   - the recommended next stage.
2. If the stage produced or updated a reviewable markdown deliverable, offer the optional browser review **before** requesting next-stage confirmation. A reviewable markdown deliverable is a product spec, design spec or Design section, architecture document, work-item, plan, or roadmap. Making the offer is mandatory. Opening the browser review is optional.

   Recommend the browser review when the deliverable is long or holds decisions the user has not yet seen in chat. Otherwise, recommend skipping it. The offer and the confirmation may share one question. Its options must then include browser review and "Skip review and continue to <next stage>"; choosing that option confirms.
3. If the user selects browser review, run the mechanism in `review-runtime.md`. Request next-stage confirmation only after **Approve** (or a separate explicit confirmation in chat). **Disapprove** rejects only this review version. Stop without confirming the document or entering the next stage. Preserve its source, tell the user it was rejected, and ask what to do next. Do not automatically revise or roll back the source. If the user declines a separate review offer, ask for confirmation in chat. Declining a browser review is not confirmation.
4. A stage report that asks only to continue to the next stage before making the required offer is invalid.

The gate never creates a boundary that has been waived. When the session's execution mode waives a stage confirmation, it also waives the review offer there. These execution modes waive a stage confirmation:

- a Goal Wrap, single work-item or multi-phase;
- mode (b), before its Plan stop.

The build–review loop is not a stage-confirmation boundary. For Story 0's stop, its recorded `[stop: user-confirm]` / `[stop: skip]` policy stays authoritative.

## 9. Terms

Every skill uses these words with one meaning only.

- **stop**: end the turn and wait for the user's reply before doing more work. "Halt" and "pause" are not used for it.
- **ask**: put a question to the user in the §7 format, then stop until it is answered.
- **confirm**: give the user's explicit go-ahead at a stop. **User-confirmed** content is content the user answered or confirmed, never content a Goal Wrap inferred. **Approve** names the review runtime's accept action, which alone confirms nothing (§8). **Disapprove** names its reject action; it stops the review without confirming the source or the next stage (§8).
- **assumption**: a decision made without the user's answer, recorded as `A-n`.
- **route to X**: hand the work to X in the same run (§7 Routing). A **handoff** is the message that carries it: the target, the execution mode, and the granularity. For a quick change, it names the quick lane instead of the execution mode and the granularity.
- **the user**: the person who works with AIPilot. People who use the product being built are **end users**. "Target user", "new user", and "power users" also mean end users.
- **execution mode**: the Gate 1 choice, (a), (b), or (c), always written in full. A skill's own modes carry a capital: Build Mode, Diagnosis Mode, Roadmap Mode, Breakdown Mode, Arbitration Mode, Architecture Baseline Mode, 0-to-1 Mode, and Iteration Mode.
- **Approach Challenge**: `dev-builder`'s evidence-based proposal to change an approach choice that the Plan records. A clean-context **arbiter** rules on it in `dev-plan-builder` Arbitration Mode. An **approach pre-check** is the arbiter's check of a risky approach choice before the Plan's stage report.
- **goal mode** is the user's choice; the **Goal Wrap** is the autonomous run that the choice starts.
- **blocker**: a situation that stops the run because only the user can resolve it. Examples are a fired Plan Stop Condition, a code review that will not converge, and a Diagnosis dead end. Under a Goal Wrap, only the Gate 1 list is a blocker. A **blocking question** is one that the work cannot continue without; Open Questions tag it `blocks implementation`.
- **scope**: what a change covers, as in "out of scope". The kind of change, the frontmatter `scope:` value, is its **scope type**. A **review scope** is the unit that one code review covers. A **release scope** is the set of work-items that one release ships.
- **fresh**: produced in this run, after the latest change that it covers. **evidence**: what proves a claim. Verification evidence is the command and its decisive output, quoted. `dev-builder` produces it, and `code-reviewer` checks it without rerunning it.
- **stage**: one step of the workflow, owned by one skill. **phase**: one entry of `dev-phase-plan.md`, built as one work-item. **unit**: what a granularity stop closes: a task, a story or task group, or the whole work-item.
- **code review**: `code-reviewer` checks the code. **browser review**: the user annotates a rendered document or prototype in the review runtime; a **review offer** is the §8 offer of one. **self-review**: the builder checks its own diff. A bare "review" appears only where a file means one kind throughout: code review in `dev-builder` and `code-reviewer`, browser review in `review-runtime.md`.
- **stage report**: what a stage reports at its end (§8). **stop report**: `dev-builder`'s report at a unit's stop. **completion report**: `dev-builder`'s report when a work-item's build is done. **final report**: the report that ends a Goal Wrap.
- **architecture view**: one diagram of the system's architecture: a Container or Component view (§7 Architecture views). `architecture.md` holds the current views. A Plan's Architecture subsection holds the views that its change alters.
- **archive** a memory entry: move it to `memory/archive.md` in the order of §2. A finished work-item is merged, never archived.
- **merge-back**: the §6 bookkeeping that folds a finished work-item into the state documents. **merged**: the status of a work-item or phase after its merge-back. Merging a branch is always written as **git merge**.
- **lane**: the workflow path chosen once for a new request: Quick, Standard, or Project (`workflow-orchestrator` Lanes).
- **quick change**: a bounded trivial change that passes every check in `workflow-orchestrator` `references/quick-lane.md` and skips work-item ceremony.
