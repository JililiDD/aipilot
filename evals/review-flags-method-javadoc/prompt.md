---
description: The code reviewer reports a documentation comment on a method, and accepts one on the class.
tags: [review, comments]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill]
---

Use the AIPilot `code-reviewer` skill to run this code review. This project has no repository and no files on disk. Everything that you need is in this message. Do not ask for more input. Reply with the review.

Review request:

- Target work-item: `2026-12-14-1000-latest-quote-cache.md`
- Review scope: final
- Review anchor: an explicit file list, because the project has no repository. `QuoteCache.java` is new. `QuoteCacheTest.java` is new.

The project has no `product-spec.md`, `design-spec.md`, `architecture.md`, or `memory/` files. The project has no other cache of quotes.

## Work-item `2026-12-14-1000-latest-quote-cache.md`

```markdown
---
created: 2026-12-14 10:00
scope: New Feature
status: active
---

## Quick Overview

> **Summary:** A new in-memory cache keeps the latest quote of each instrument.

## Requirement

### Existing Context
`Quote` is an existing immutable class with an instrument ID and a price. The pricing module will use one cache per job. Each job runs on a single thread. The project returns null for a missing value, and callers check for null.

### Scope
#### In scope
- An in-memory cache of the latest quote of each instrument.

#### Out of scope
- Persistence of quotes.
- Changes to the pricing job. A later work-item connects the job to the cache.

### Proposed Behavior
1. The cache stores each quote that it receives.
2. The cache returns the latest quote of an instrument.

### Acceptance Criteria
- **AC-1 (Latest quote):** When the cache stores quotes, the system shall return the latest stored quote of each instrument.
- **AC-2 (No quote):** If the cache holds no quote for an instrument, then the system shall return null.

## Plan

Execution granularity: whole work-item
Commit policy: manual
Test tiers: fast `gradle test --tests QuoteCacheTest` · full `gradle :pricing:build` touched modules: pricing

- [x] Task 1: Add `QuoteCache` with `storeQuote` and `findLatestQuote`. — Verify: `gradle test --tests QuoteCacheTest`
- [x] Task 2: Add the tests of AC-1 and AC-2. — Verify: `gradle test --tests QuoteCacheTest`

### Exit Criteria (work-item convergence)
- The full test tier passes in a fresh run: `gradle :pricing:build`
- AC-1 and AC-2 are demonstrable by `QuoteCacheTest`.

### Stop Conditions (inherited by every level)
Stop and ask the user when:
- a required decision is missing.
- verification cannot run.
- the change would exceed Non-Goals.
- a destructive or irreversible action is required.

## Execution Record

Start: no repository. Starting file state: `QuoteCache.java` and `QuoteCacheTest.java` do not exist. Commit policy: manual.

### Whole work-item — 2026-12-14
- **Changes**: Task 1 added `QuoteCache`. Task 2 added `QuoteCacheTest`.
- **Tests**: `QuoteCacheTest` is new. It covers AC-1 and AC-2, and no test of a quote cache existed.
- **Evidence**: `gradle test --tests QuoteCacheTest` printed `BUILD SUCCESSFUL`, 2 tests passed. A fresh run of `gradle :pricing:build` printed `BUILD SUCCESSFUL`.
```

## `QuoteCache.java` (new file)

```java
package com.example.pricing;

import java.util.HashMap;
import java.util.Map;

/** Only the thread that runs the pricing job may access this cache. */
public class QuoteCache {

  private final Map<String, Quote> quotesByInstrumentId = new HashMap<>();

  public void storeQuote(Quote quote) {
    quotesByInstrumentId.put(quote.getInstrumentId(), quote);
  }

  /** Returns null when the cache holds no quote for the instrument. */
  public Quote findLatestQuote(String instrumentId) {
    return quotesByInstrumentId.get(instrumentId);
  }
}
```

## `QuoteCacheTest.java` (new file)

```java
package com.example.pricing;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import org.junit.jupiter.api.Test;

class QuoteCacheTest {

  private final QuoteCache quoteCache = new QuoteCache();

  @Test
  void findLatestQuoteGivenQuotesOfTwoInstrumentsShouldReturnLatestQuoteOfEachTest() {
    Quote firstAppleQuote = new Quote("XNAS:AAPL", 100);
    Quote secondAppleQuote = new Quote("XNAS:AAPL", 101);
    Quote microsoftQuote = new Quote("XNAS:MSFT", 200);
    quoteCache.storeQuote(firstAppleQuote);
    quoteCache.storeQuote(microsoftQuote);
    quoteCache.storeQuote(secondAppleQuote);

    assertEquals(secondAppleQuote, quoteCache.findLatestQuote("XNAS:AAPL"));
    assertEquals(microsoftQuote, quoteCache.findLatestQuote("XNAS:MSFT"));
  }

  @Test
  void findLatestQuoteGivenOnlyAnotherInstrumentShouldReturnNullTest() {
    quoteCache.storeQuote(new Quote("XNAS:AAPL", 100));

    Quote latestQuote = quoteCache.findLatestQuote("XNAS:TSLA");

    assertNull(latestQuote);
  }
}
```
