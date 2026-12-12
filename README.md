# KNIGHT BRAWL

A 2D platform fighter inspired by *Super Smash Bros.* — retro pixel art, four
fighters, single-file HTML5 build. All sprite atlases were produced with a
local ComfyUI → chroma-key → forge-QC pipeline (see
`sprite-production/` on the build machine; pipeline scripts live in the
`dashboard-sprite-production` skill).

## Play

Open **`knight-brawl.html`** in any modern browser — everything (sprites,
code, stage) is embedded in that one file. No server needed.

Or from the chat desktop app: `::preview{file="knight-brawl.html"}`.

## Fighters

| Fighter | Style |
|---|---|
| Gothic Knight | balanced swordfighter, crimson cape |
| Beast | small & quick, lightning tail |
| Reptile | heavy bruiser, flame tail |
| Mage | tall zoner, staff caster |

Each fighter ships 7 animation states (idle, walk, jump, fall, attack, hurt,
death) as QC-gated atlas strips.

## Controls

| Action | P1 keyboard | P2 keyboard | Xbox controller |
|---|---|---|---|
| Move | A / D | ← / → | left stick or D-pad |
| Jump (×2) | W | ↑ | **A** |
| Attack | F | K | **X** |
| Drop through ledge | S | ↓ | stick down / D-pad ↓ |
| Pick fighter (menu) | A / D | ← / → | stick / D-pad (pad 0 = P1, pad 1 = P2) |
| Start vs CPU | 1 | — | **A** |
| Start two players | 2 | — | **X** |
| Rematch | R | — | **A** (on game over) |

Keyboard and controller merge — either works at any time. Pad 0 drives P1,
pad 1 drives P2, so two controllers = local versus.

## Repo layout

```
shell.html         page template (script placeholders)
game.js            engine: physics, input (keyboard+Gamepad API), AI, HUD
assets.js          GENERATED — per-character base64 atlas packs; do not edit
knight-brawl.html  GENERATED — shell + assets + game concatenated
```

Rebuild the single file after editing `game.js`:

```bash
node --check game.js
python3 - <<'EOF'
from pathlib import Path
gb = Path.home() / "Apps/Castlevania Mon App/knight-brawl"
shell = (gb / "shell.html").read_text()
html = shell.replace("/*__ASSETS__*/", (gb / "assets.js").read_text())
html = html.replace("/*__GAME__*/", (gb / "game.js").read_text())
(gb / "knight-brawl.html").write_text(html)
print("built", len(html), "chars")
EOF
```
