# Matterbridge Workspace Instructions (v.1.0.7)

Apply the [shared agent instructions](../AGENTS.md) to all work in this repository. VS Code also loads that file on its own (`chat.useAgentsMdFile`), so this link is a fallback for clients that do not. It is the single source for the shared instructions — do not duplicate any of it here, edit AGENTS.md instead.

## Copilot specifics

- The rule files AGENTS.md lists under [.agents/rules](../.agents/rules/) are mirrored by [.github/instructions](instructions/), which apply automatically to the file types they are scoped to.
- The skills it lists under [.agents/skills](../.agents/skills/) are also available as agent skills in [.github/skills](skills/), invocable as slash commands and discovered automatically.

## Upstream Reference

Adapted from the [example plugin instructions](https://github.com/Luligu/matterbridge-example-dynamic-platform/tree/8bf59991628a71e37c441e86a7a91372fe3bc778) on 2026-09-27: agent guidance v.1.0.3, endpoint guide v.1.0.2, testing standards v.1.0.5, and context-check skill v.1.0.0. Keep local paths, supported Node.js versions, and available scripts authoritative when incorporating later upstream changes.
