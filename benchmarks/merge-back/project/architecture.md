# Seed Shelf Architecture

## Container View

```mermaid
flowchart TD
  MEMBER["Person: member"]
  VOLUNTEER["Person: volunteer"]
  subgraph SYSTEM["System: Seed Shelf"]
  direction TB
  WEB["Service: web app (Node.js)"]
  NIGHT["Batch job: night job (Node.js)"]
  DB["Data store: library database (SQLite)"]
  end
  MEMBER -->|"opens the member page (HTTPS)"| WEB
  VOLUNTEER -->|"scans packets (HTTPS)"| WEB
  WEB -->|"saves loans and offers"| DB
  NIGHT -->|"updates offers"| DB
```

## Runtime Notes

- **Web app:** It renders every page on the server. The kiosk and the desk use the same pages with different rights.
- **Night job:** It moves expired offers to the next member at 02:00, and it queues the season reminders at 03:00. Each task runs in its own transaction, so a failed task never blocks the other one.
- **Paper slips:** The desk browser prints them. The server keeps no copy.
