# Power Tools Settings

Configure project menu apps, Quick Actions defaults and Agent Usage collection from a dialog in the command palette.

![Power Tools Settings](preview.png)

## What you see

A native dialog with a section list on the left and a scrolling page on the right. Match Herdr Settings: 880 wide, 620 tall or 85% of a shorter window, a 190 px section list (148 px in a window under 700 px), and settings as rows in rounded cards under short headings. External Apps lists enabled launchers in menu order with switches and reorder arrows. Quick Actions shows the script directory and timeout in minutes. Agent Usage shows a switch for each agent (Claude Code, Codex, GitHub Copilot CLI) and a **Collect devcontainer usage** switch, all on by default. Under it, **Other models** lists the models Agent Usage found that are not Anthropic's or OpenAI's, each with an Auto, Other and Claude (or Codex) choice, and the rest behind **Show all**. An other model's row also has **Price…**, which turns it into input, cached and output fields in USD per million tokens. **Patterns** lists the `*` patterns, each with the same choice, **Price…** and an ×, and adds new ones.

## How it behaves

Enable, disable and reorder apps, edit a custom launcher, or restore the presets after confirmation. Choose the local script folder with the system picker. Apply the timeout to future background jobs. Turning off devcontainer usage makes the next Agent Usage refresh collect only host sessions on every machine. A choice overrides how Agent Usage classified that model, a price gives an other model its dollars, and the open dialog collects again under either. Escape closes the dialog.

## Built from

Use the host’s theme, native input controls, folder picker and expected-text file writes. The three project menus read the enabled list in `external-apps.json`. The runner reads the script directory and timeout from its existing shared keys. Store the agent switches in shared `agent-usage.<id>` and the devcontainer switch in shared `agent-usage.collectDevcontainers`; only `false` disables one. Read the seen models from shared `agent-usage.models` and write the choices to shared `agent-usage.modelRules` as `{ name or pattern: "other" | "agent" }` and the prices to shared `agent-usage.modelPrices` as `{ name or pattern: { in, out, cached? } }`, with `model-rules.js`, the same file as Agent Usage's.

## Done when

Opening preferences preserves the current configuration. Disabling and re-enabling a custom app keeps its launcher arguments and definitions for other platforms. A stale write preserves the disk version. All sections are accessible from the palette entry. The gear in Quick Actions and the warning in Agent Usage each open their section directly.
