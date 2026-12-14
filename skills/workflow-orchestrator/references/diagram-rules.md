# Diagram Rules

This plugin reference is part of the constitution (`document-system-spec.md` §7). It lives only in the plugin and follows the same change rule.

## Flowcharts

The review page draws Mermaid. Write only this safe subset, which parses everywhere and stays readable:

- every diagram starts with `flowchart TD`, so that long code names stack top-down;
- subgraphs, such as Before and After tracks, stack top-down too. Each `subgraph ID["title"]` has `direction TB` as its first line and closes with `end`. Subgraphs do not nest;
- one line after the last subgraph orders the subgraphs, for example `BEFORE ~~~ AFTER`. Without it, Mermaid may draw After first;
- each other line holds one statement. Nodes are `ID["label"]` or `ID{"label"}`, and links are `-->` or `-->|"label"|`. Links join nodes, never subgraphs;
- a node ID starts with a letter and holds only letters, digits, and `_`. It is never a Mermaid keyword, such as `end`;
- every label is in double quotes. It holds no `"`, `<`, `>`, `|`, or backtick. Write `List<T>` as `List of T`.

## Architecture views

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
