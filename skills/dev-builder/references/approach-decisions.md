# Approach Decision Discipline

Use the steps for your role:

- In Build Mode or Diagnosis Mode, follow steps 1–7. For a choice that the Plan owns, use Approach Challenge below instead of changing it yourself.
- In planning, apply the same comparison to choices that shape the Plan.
- In Arbitration Mode, use Explore, Gate, Rank and Evidence as `dev-plan-builder` directs. Return the result without changing project files. Never ask, route, record or run another arbiter. Return failed gates instead of a ruling if no candidate survives.

## Compare approaches

Compare implementations only. Keep the specified behavior, acceptance criteria, UI decisions, contracts and story scope fixed.

1. **Explore**: look for candidates that differ on one of these points:
   - where the change lives, such as the layer or the module;
   - which mechanism it uses;
   - what it reuses.

   Always list these two as candidates: the smallest change, and the candidate that reuses the most existing code. Listing them does not choose them. These two can be one candidate. Variants of one idea are one candidate. Make each one the best version of its strategy. Never add a candidate only to fill the list.

   Write every candidate in one line before you gate or rank any of them. Give each candidate these two facts:
   - its source: an existing practice in the project with its file, a feature of a library or framework, or a named general technique;
   - the condition under which you would choose it, written as "Choose this if …".

   Drop a candidate that has no source or no such condition. It is not a real alternative.
2. **Gate**: drop a candidate when one of these is true:
   - It is not correct: it misses a cited acceptance criterion, or, as a bug fix, it treats the symptom instead of the root cause.
   - It is out of scope, because it does one of these things:
     - It changes specified behavior, a contract, or the UI.
     - It crosses a Non-Goal.
     - It violates the Surgical changes or Keep existing tests rule in the Engineering Rules of `dev-builder`. Reject unrelated edits. Limit formatting to changed lines unless CI formats whole files. Change shared code only when needed and include verification of its other callers. Never weaken, skip or delete a test to make a change pass. Change an existing test only when the requirement changed, and record why. Extending a test per `engineering-rules.md` Test design is not such a change.
   - It contradicts the recorded decisions or lessons, or the project's conventions.
   - The Plan's checks cannot verify it.
   - It risks security or data loss.

   **Zero candidates**: if no viable candidate remains, record the failed gates. Do not rank, choose or implement a rejected candidate. Route the blocking constraint to its section owner (§7 Routing). If no viable approach remains after routing, stop and report the blocker, even under a Goal Wrap. Never relax a constraint silently.

   If exactly one viable candidate remains, skip ranking. Still apply Evidence, Decide and Record, including any required user decision.

   **Simpler outside the scope**: a candidate that only the scope gate dropped can still matter to the user. Check whether it would rank first by a clear margin without that gate. If so, still choose among the survivors. Then ask the user (constitution §7) whether to change the specification. Name the criterion to relax and what the candidate gains. On yes, route to the owner of that section. Under a Goal Wrap, do not ask. Record the candidate with the choice (step 6), and the final report lists it.
3. **Rank** the survivors by these criteria, earlier ones first. An earlier criterion decides only when the survivors clearly differ on it. If the difference is small, go to the next criterion:
   1. reuse before new code, preferring sources in the Reuse Scan's order: project code, Story-0 `base` code, helpers, installed dependencies, then native or standard-library features;
   2. smallest blast radius: fewest files, modules, callers, and public interfaces touched;
   3. consistency with the surrounding code's structure and layering;
   4. simplicity: fewest new concepts, abstractions, and state; explicit data flow; nothing built for unproved needs;
   5. testability, including a regression guard for a bug fix;
   6. reversibility;
   7. runtime qualities (performance, resources, concurrency), only when the requirement or context makes them matter.

   Sometimes the smallest change needs duplication or a workaround that the next change will likely undo. In that case, prefer a cleaner candidate only if it still passes the scope gate. Otherwise, take the smallest change, and report the cleanup as a `BACKLOG.md` candidate.
4. **Evidence** (at any step): when a claim decides a gate or a ranking, check it with a probe that leaves project files untouched. Do this before you rely on the claim. Such a claim is, for example, about a library's behavior, performance, or compatibility. Example probes are a scratch script, a REPL, and the official documentation. Prototype two candidates, outside the project, only when reasoning and probes cannot settle the claim.
5. **Decide**: choose the best candidate yourself. Ask a §7 question, led by your recommendation and its trade-off, only when the choice adds a dependency or:
   - changes cost, performance, or security posture;
   - is hard to reverse;
   - binds future work-items;
   - depends on the user's priorities, when the top candidates are close.

   Under an active Goal Wrap, do not stop for an implementation approach decision. Proceed with the recommendation, and record the rationale. The run's final report lists each choice that you would otherwise have asked about.
6. **Record**: during planning, use the Plan's Approach Decisions and the planning rules for memory. During implementation, record the choice as follows:
   - If the choice constrains future work-items and is not visible in the state documents, record it in `memory/decisions.md`.
   - If the choice is task-scoped, record it in the Execution Record.

   Record the chosen candidate, each other candidate with the gate that it failed or the criterion that it lost on, and the evidence. For each dropped candidate, name the specific rule that it breaks or the criterion that it lost on. Say what in the candidate causes that result. A general reason, such as "failed a constraint" or "lost on reuse", is not enough. Record the source and the "Choose this if" condition of every candidate. Before you implement, re-run any Reuse, Maintainability, or YAGNI scan that the choice invalidates.
7. **Revisit**: when evidence found while implementing contradicts a claim that the choice rested on, stop forcing it. Return to the Gate with the new evidence, and record why the approach changed. This step covers your own choices. For a choice that the Plan's Approach Decisions record, raise an Approach Challenge instead.

## Approach Challenge

The main agent follows this procedure when the trigger in `dev-builder` applies. On resuming, use the recorded steps and count earlier rulings toward the limit.

1. Append the challenge to the Execution Record. Name the recorded choice, the contradicted premise or the new candidate, the evidence, and the proposed candidate. Also name the cost of switching now, such as tasks to redo.
2. Until the challenge ends, do not continue the tasks that depend on the choice. Continue the other tasks.
3. Run the arbiter in a clean-context sub-agent. Give it the challenge and the work-item, with read access to the code. Do not give it this conversation.
4. If the arbiter reports no viable candidate, apply the zero-candidate rule instead. Otherwise, act on the ruling:
   - **Keep**: continue with the recorded choice. If you have new evidence against the ruling, you may answer once. The arbiter then rules a second time on that evidence only.
   - **Switch**: outside a Goal Wrap, ask the user (constitution §7). Lead with the arbiter's ruling. Give both sides' reasons. Under a Goal Wrap, do not ask. When the Switch goes ahead, route to `dev-plan-builder` to apply it to the Plan.
   - **Escalate**: ask the user, with both sides' reasons. The arbiter never rules Escalate under a Goal Wrap.
5. Allow at most two rulings. Outside a Goal Wrap, a disagreement that remains after the second ruling goes to the user. Under a Goal Wrap, the second ruling is final.

Use only a result that the main agent receives and can inspect. Failed gates with no survivor count as a result. Only if no such result is available, use this fallback:

- Outside a Goal Wrap, ask the user.
- Under a Goal Wrap, rule as the main agent. Then record `clean-context result unavailable`.

Record every challenge, ruling, and outcome in the Execution Record. A Goal Wrap's final report lists each challenge and its ruling.
