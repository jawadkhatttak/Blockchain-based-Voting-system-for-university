# Project documentation

The diagrams are written in [Mermaid](https://mermaid.js.org/), which GitHub renders directly. In VS
Code, install the *Markdown Preview Mermaid Support* extension and open the Markdown preview
(`Ctrl+Shift+V`).

| Document | What it answers |
| --- | --- |
| [1. System architecture](01-architecture.md) | What are the parts, where do they run, and how do they talk to each other? What does each part know? |
| [2. Module dependencies](02-module-dependencies.md) | Which packages and source files depend on which? |
| [3. Sequence diagrams](03-sequence-diagrams.md) | In what order do the parts communicate during login, registration, voter-list updates, voting and closing? |
| [4. Process flowcharts](04-flowcharts.md) | Which checks are made, and what happens when each one fails? |
| [Component reference](COMPONENTS.md) | Contract rules, relayer pipeline, backend endpoints, frontend pages |
| [Setup, testing and deployment](SETUP.md) | Installing, configuring, testing, deploying, troubleshooting |
| [Starting a new election](NEW-ELECTION.md) | Resetting for a demo or a real election |
| [Hosting a demo](DEPLOYMENT.md) | Let others open the demo on their phones: a public link from your laptop, or Vercel + Render |
| [Roadmap](ROADMAP.md) | Missing features and ideas for contributors |

Start with **1**, then read **3** for the student journey. **4** is the reference for "why was this
rejected?". **2** and the component reference are for working on the code.

Screenshots used in the main README are in [`images/`](images/).
