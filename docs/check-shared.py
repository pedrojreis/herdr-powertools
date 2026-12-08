"""Check the helpers shipped in more than one standalone mod."""
from pathlib import Path
import sys

PACKAGES = Path(__file__).resolve().parents[1] / "packages"
COPIES = {
    "alias.js": {"hide-names", "tabs-names", "pane-names", "toast-names", "spaces-sidebar", "mark-agents-unread", "agent-usage", "back-and-forward", "side-names"},
    "fieldkeys.js": {"file-editor", "project-search", "go-to-file"},
    "remote.js": {"file-editor", "project-search"},
    "external-apps.js": {"file-explorer", "project-search", "spaces-sidebar"},
    "app-config.js": {"file-explorer", "project-search", "spaces-sidebar", "powertools-settings"},
    "git-guard.js": {"git-panel", "git-diff"},
    "sh.js": {"agent-usage", "file-explorer", "git-diff", "git-panel", "go-to-file", "project-search", "spaces-sidebar"},
    "shortcut.js": {"spaces-sidebar", "mark-agents-unread", "file-editor", "file-explorer", "spotify-mini"},
    "model-rules.js": {"agent-usage", "powertools-settings"},
    "usage-agents.js": {"agent-usage", "powertools-settings"},
}


def check():
    errors = []
    for name, required in COPIES.items():
        files = sorted(PACKAGES.glob(f"*/mods/*/{name}"))
        present = {path.parent.name for path in files}
        for mod in sorted(required - present):
            errors.append(f"Missing {name} in {mod}")
        for path in files[1:]:
            if path.read_bytes() != files[0].read_bytes():
                errors.append(f"{path.relative_to(PACKAGES)} differs from {files[0].relative_to(PACKAGES)}")
    return errors


if __name__ == "__main__":
    problems = check()
    for problem in problems:
        print(problem, file=sys.stderr)
    sys.exit(bool(problems))
