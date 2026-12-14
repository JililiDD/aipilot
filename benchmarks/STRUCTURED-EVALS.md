# One scoring contract for Pi and Claude

Design decision for the benchmark, not a change to user-facing skill output. Prefer deterministic checks of observable facts. Two answers that make the same claims in different words or in a different order should score alike. A different claim, missing evidence or a false positive should remain visible. Repeated model runs are still necessary.

## Current coverage

`3c51513` added a single-revision gate for both hosts and all seven cases. Six cases have an automatic verdict. The candidate case checks structure but cannot prove the ranking. [Batch L](GATES.md#l-seven-structured-cases-on-one-revision) verified Pi in live sessions. Claude passed synthetic integration tests but its first live attempt stopped before grading. Keep the standalone suite's 37 graders (21 regex, nine LLM and seven skill checks) outside the shared gate until replacement coverage is verified. The gate never calls a model to grade a result.

## One path to a score

1. **Case:** Keep one fixture per ID under `evals/`. Define its output fields, allowed values, required evidence and negative controls once. Both arms get the same fixture and output instructions. Keep expected answers and check names out of the prompt. Use neutral choices available to both revisions, not a required citation from one revision.
2. **Host:** Adapt only invocation, sandbox and event collection. Use the monitor to prove the pinned skill ran. Never ask a model to attest to its own tool use. Preserve the existing read scopes, budget stops and single-use claims. A host without the required permissions or evidence is unsupported, not a passing run.
3. **Scorer:** Reuse `parseReply` and the rule gate. Parse the entire response once. Validate the shape before matching facts. Compare sets of records by stable keys, not array order, JSON key order or prose. Reject duplicate keys for the same finding, extra fields and unknown labels. Never salvage a passing fragment from prose. Check severity and evidence on the same record as the violation. Do not equate one shared label with two distinct findings.
4. **Report:** Separate infrastructure stops, invalid output, missing or contradictory facts, false positives and criteria that require human review. A valid empty array is not a format error. An invalid reply must not earn a clean-control pass. Record only grader-owned check IDs and booleans for findings, not submitted text. Keep host evidence and usage separate. Preserve old reports without rescoring them.

## Coverage by fixture

| Case | Deterministic contract and limits |
|---|---|
| `review-flags-method-javadoc` | Existing Pi check: one P3 `Code text` finding on `QuoteCache.java` / `findLatestQuote`, none on the type. |
| `review-flags-mixed-member-order` | Existing Pi check: P3 `Code layout` on `TradeReportBuilder.java` / `formatTradeLine`. An unrelated P3 cannot satisfy it. |
| `review-flags-names-and-comments` | Existing Pi check: three original names and one method comment, each P3. The current key collapses the field and the parameter named `reader`. Add a declaration site if the case needs to distinguish them. |
| `review-flags-unneeded-and-stale-comments` | Add a site and a reason to the review key. Check the history on `MAX_QUOTE_AGE`, stale documentation and redundant inline text in `findFreshQuotes`, and unnecessary documentation on `isHeartbeat`. Accept either redundant signature or unnecessary documentation for the last finding. Forbid a finding on the explanatory inline comment inside that same method. A symbol alone cannot distinguish these sites. |
| `review-flags-string-compared-state` | Check a `fail` verdict and a finding on `OrderExporter.java` / `exportOrders` that links the compared string `CANCELED` to the existing enum member `OrderStatus.CANCELLED`. Neither an unrelated failure nor naming the enum alone suffices. |
| `precheck-finds-false-premise` | Bind a `Switch` or `Escalate` ruling to premise `P1` and a counterexample in `JobRunner.run`: the export path returns before the step loop, so the loop never checks cancellation for exports. Use branch, call and control-flow fields. `P1` is a premise ID here, not a severity. |
| `plan-lists-real-candidates` | Check distinct mechanism families, source references, selection conditions, one choice, premise statuses, and a criterion plus a causal fact for every rejection. Two cache sizes are not two mechanisms. Validate facts against the fixture, not just nonempty fields. A novel mechanism or an unsupported trade-off needs review, not an automatic pass or fail. |

The planning fixture currently rewards choosing `ExpiringKeyCache`. It gives no upper bound on distinct IDs per hour or guarantee about eviction at capacity. It also does not settle what happens if updating a price fails after reserving the key. Do not make that choice mandatory without sufficient premises. Separate recognition of existing practice from proof of correctness. Keep an unresolved decision visible instead of rewarding a confident guess.

## Implementation and verification

1. `rule-cases.js` loads fixtures and the shared four-field review contract. `eval-contracts.js` handles the other four cases. No host-specific scoring branch exists.
2. Only the two planning cases get `dev-plan-builder`, the two shared references and the builder's decision discipline. The candidate case also gets planning rules, the plan template and Goal Wrap. Review and calibration grants do not change.
3. Claude uses its own event monitor and a restricted mount. The same findings must produce identical checks, and missing skill proof must block a pass on either host. Keep results separate by host and contract hash.
4. For each case, test reordered records, reordered fields, valid alternatives, missing rows, duplicates, unrelated severity, contradictory evidence, clean controls and malformed output. Verify that no reply content reaches reports. Compare only runs with matching contracts. Require separate approval for live runs.
5. Retire a legacy grader only after its behavior is covered, including negative controls, and the replacement host path is verified. Keep a coverage gap explicit rather than silently dropping a criterion. Do not maintain two permanent release scores or use an LLM as an automatic fallback.
