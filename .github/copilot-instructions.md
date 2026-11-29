# Matterbridge Workspace Instructions (v.1.0.8)

Apply the [shared agent instructions](../AGENTS.md) to all work in this repository. VS Code also loads that file on its own (`chat.useAgentsMdFile`), so this link is a fallback for clients that do not. It is the single source for the shared instructions — do not duplicate any of it here, edit AGENTS.md instead.

## Copilot specifics

- The rule files AGENTS.md lists under [.agents/rules](../.agents/rules/) are mirrored by [.github/instructions](instructions/), which apply automatically to the file types they are scoped to.
- The skills it lists under [.agents/skills](../.agents/skills/) are also available as agent skills in [.github/skills](skills/), invocable as slash commands and discovered automatically.

## Upstream Reference

Adapted from the [example plugin instructions](https://github.com/Luligu/matterbridge-example-dynamic-platform). When working on agent guidance, check whether upstream has newer versions of the agent guidance, endpoint guide, testing standards, or context-check skill than the local copies. Keep local paths, supported Node.js versions, and available scripts authoritative when incorporating later upstream changes.
