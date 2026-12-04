# dsh-t3-model-picker

A model picker for the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) composer,
ported from [T3 Code](https://github.com/pingdotgg/t3code)'s model selector.
This fork of [yusufameri/dsh-t3-model-picker](https://github.com/yusufameri/dsh-t3-model-picker)
adds per-model reasoning-effort memory and custom provider icons.

![The picker: provider rail, grouped search, favorites and jump shortcuts](assets/demo.gif)

Open the picker with `Cmd`/`Ctrl`+`Shift`+`M`, search across every provider,
star what you use, and reach the first nine rows with
`Cmd`/`Ctrl`+`1`…`9`.

## Credit

The selector this plugin implements is T3 Code's `ProviderModelPicker`. The
provider rail, the borderless search field, the row layout with a provider
footer, the favorites model, the tiered search ranking, and the `Cmd`+`1`…`9`
jump chords are all theirs. T3 Code is
[open source under MIT](https://github.com/pingdotgg/t3code/blob/main/LICENSE);
this port keeps the same behaviour and swaps the data underneath for DeepSeek
Harness's model directory. Please support the original project.

## Features

- **Provider rail.** A 44px column with `Favorites` first and one tile per
  advertised provider. The active entry carries a primary-colored indicator.
- **Search.** The field takes focus when the picker opens. Matching uses tiered
  scoring over the model name, its description, the provider id and the
  provider name, including subsequence matching for queries of three characters
  or more, with a small boost for favorites. Results are grouped under provider
  headings.
- **Favorites.** A star on every row, stored in the browser under
  `dsh.t3-model-picker.favorites.v1` as `[{ provider, model }]`. The Favorites
  rail entry lists them grouped by provider.
- **Jump shortcuts.** `Cmd`+`1`…`9` on macOS, `Ctrl`+`1`…`9` elsewhere, select
  the first nine rows of the visible list; each of those rows shows its chord in
  a `kbd` chip. The listener is live only while the card is open.
- **Toggle shortcut.** `Cmd`+`Shift`+`M` on macOS, `Ctrl`+`Shift`+`M`
  elsewhere, opens the card when it is closed and closes it when it is open,
  from anywhere in the window including the composer editor. The trigger's
  tooltip carries the chord. On a locked session the chord is inert, as the
  trigger is. The shift leaves the bare `Cmd`+`M` text binding alone.
- **Unavailable models.** Providers the host does not report as routable are
  marked on their rows, on the rail tile's tooltip, and on the trigger.
- **Reasoning effort.** Choose a level in the effort footer. When you switch
  back to that provider/model in this picker, it restores the level you chose,
  including after a page reload. Two providers with the same model ID keep
  separate choices. If the saved level is no longer offered, the picker uses
  the model's current default. Where a **Default** row is offered, choosing it
  clears the saved override. Models without effort levels have no footer.
- **Provider icons.** Select a provider in the left rail, then use **Change
  icon** to choose a local PNG, JPEG, or WebP (up to 2 MiB, 4 megapixels,
  4096 px per side). Only a 64×64 thumbnail is saved; nothing is uploaded.
  The same icon appears in the rail, search results, model rows and composer
  trigger. **Reset** brings back the provider's initials.

These preferences are local to this browser and site, like favorites. They don't
change the global DSH default, override an existing session on page load, or
change how the separate `/model` command picks a model.

## Install

Install **this fork** from GitHub (no build step):

```sh
dsh plugin --profile web add github:WUZICANGJIE/dsh-t3-model-picker#main
```

The fork uses the same plugin ID as upstream and replaces it; don't install
both side by side. The unqualified npm package is the upstream version and
doesn't contain these fork changes.

## Screenshots

| Picker open on Favorites | Grouped search results | Favorites after starring |
|---|---|---|
| ![Favorites pane](assets/picker-open.png) | ![Search grouped by provider](assets/search-grouped.png) | ![Favorites list](assets/favorites.png) |

## How it works

The composer's `conversation.input.model` seat is a `single` slot. Two
occupants can coexist there at different priorities, and the lowest live
priority renders, so this plugin registers at `-1` and the shipped
`ModelSelect` at its default `0` stops rendering.

Both read the *same* per-session model directory (`ctx.modelDirectories`), which
is also what the `/model` command popup uses. A model chosen here is what those
surfaces show next, and a selection made there is what this picker highlights.

| File | Role |
|---|---|
| `package.json` | Bundle manifest: `dsh.bundle.patch` plus the `dsh.client` web half |
| `cordis.patch.yml` | One `insert` row mounting the bundle |
| `index.js` | Host half — empty; the feature is entirely browser-side |
| `client.js` | Client half: the picker, its styles, favorites and shortcuts |

## Differences from T3 Code

Four deliberate departures, all recorded in `client.js`:

- Search results are grouped under provider headings. T3 renders one flat
  ranked list with the provider named on each row.
- A footer row keeps the reasoning-effort selector reachable. T3 keeps effort
  in a sibling control, while in DeepSeek Harness this seat is the composer's
  only effort control.
- The row of the model in use carries a check mark. This seat is single-select
  and the trigger is not always in view.
- `Cmd`/`Ctrl`+`Shift`+`M` opens and closes the card. T3 leaves opening to the
  trigger alone, so a chord bound to the trigger would mean holding `Cmd` and
  reaching for the mouse.

## Known limits

- The picker needs a session-scoped model directory. Addressed subagent
  sessions expose none, so the seat stays absent there and the chord has
  nothing to open.
- Jump chords stay open-only, as in T3. `Cmd`/`Ctrl`+`Shift`+`M` is the one
  chord that works with the card closed.
- The effort footer only ever shows models whose provider advertises reasoning
  metadata.

## Development

No build step: `client.js` is plain JavaScript in the format the client module
loader takes. Edit it and reload the page.

The shortcut and preference tests mount `client.js` in jsdom with React. They
exercise the same picker used by the composer without changing a DSH profile.
The plugin has no runtime dependencies. To run the tests with Node 24:

```sh
npm install --no-save --package-lock=false react@19 react-dom@19 jsdom@29
npm test
```

`scripts/` also holds the recording tooling used for the assets above. It drives
the running DeepSeek Harness page over the Chrome DevTools Protocol, so no
browser download is needed:

```sh
node scripts/record.mjs <run-dir>                       # frames + stills + timeline
node scripts/encode-gif.mjs <run-dir> <out.gif> --fps 12 --speed 1.8 --start 1.14
```

`record.mjs` expects the page to show a session whose composer carries the
picker, and it restores the browser's favorites when it finishes. The encoder
crops, resizes, and assembles the GIF with `sharp`; it needs no `ffmpeg`.

## Releasing

The [release guide](RELEASING.md) describes the upstream npm workflow, which
is disabled for forks. Install this fork from GitHub instead.

## License

[MIT](LICENSE). The interface this plugin reproduces comes from
[T3 Code](https://github.com/pingdotgg/t3code), MIT licensed, by its authors.
