# Card Timer

A countdown for every flashcard in RemNote's queue. You choose how many seconds each question gets and what happens when they run out.

## What it does

When a flashcard appears, a countdown starts. Reveal the answer yourself and the countdown stops. If it reaches zero first, the plugin does one of three things, depending on the **When time runs out** setting:

| Setting | At zero |
| --- | --- |
| Only warn me | The timer turns red and says "Time's up". Nothing else happens. |
| Reveal the answer (default) | The answer is revealed. You rate the card yourself. |
| Reveal the answer, then rate it Forgot | The answer is revealed, stays up for a few seconds, then the card is rated Forgot and the queue moves on. |

The third mode changes your schedule exactly as pressing Forgot would, so it has two guards:

- It only rates cards the timer itself revealed. If you reveal a card, the rating is yours.
- After 3 cards in a row with no input from you, the timer stops and waits. Walking away costs at most 3 cards.

## Settings

Settings → Plugins → Card Timer.

| Setting | Default | Notes |
| --- | --- | --- |
| Seconds per card | 15 | 1 to 3600. A change applies from the next card. |
| When time runs out | Reveal the answer | See above. |
| Seconds on the answer before rating Forgot | 5 | Only used by the third mode. |
| Where to show the timer | Bar below the queue header | Or a compact ring in the queue toolbar. |

## Controls

- **Click the timer** to pause the current card, and again to resume. A pause lasts for that card only.
- While the answer is up in the third mode, a click cancels the pending Forgot rating.
- Omnibar command **Card Timer: Turn On or Off** switches it off for every card until you switch it back on (remembered on this device). Clicking "Timer off" also turns it back on.
- Omnibar command **Card Timer: Pause or Resume This Card** does the same as a click.

## Run it

Built and tested with Node 22.

```bash
npm install
npm run dev
```

Then in RemNote: Settings → Plugins → Build → **Develop from localhost** → `http://localhost:8080`.

The plugin runs for as long as the dev server does.

## Install it permanently

RemNote installs plugins through its marketplace, including private ones:

1. Push this folder to a public GitHub repository. `repoUrl` in `public/manifest.json` is set to `https://github.com/athecoder/remnote-card-timer`, which does not exist yet: create it under that name or change the URL. RemNote reviews any plugin that contains JavaScript and needs the source for that.
2. `npm run build` creates `PluginZip.zip`. The build runs RemNote's validator first, which must be inside a git repository, so run `git init` if you have not.
3. In RemNote: Settings → Plugins → Build → **Upload plugin**.
4. The manifest has `"unlisted": true`, so the plugin stays out of the public listing. Once approved, install it from `https://www.remnote.com/plugins/athecoder-card-timer`.

Remove `"unlisted": true` to publish it for everyone.

## How it works

- `src/lib/machine.ts` is the timer as a pure state machine: state + event → new state + things to do. No RemNote imports.
- `src/lib/controller.ts` feeds it RemNote's queue events and carries out what it asks for (`queue.showAnswer`, `queue.rateCurrentCard`). It runs in the plugin's index widget, so it does not depend on how the visible widget is mounted.
- `src/lib/TimerView.tsx` draws the state, which the controller publishes through session storage. `src/widgets/timer_bar.tsx` and `timer_compact.tsx` are the two placements.

Before it reveals or rates anything, the controller asks RemNote which card is on screen and whether its answer is showing. If that is not the card it was timing, it does nothing and starts over with what is there. It never rates a card whose answer is not visible.

## Tests

```bash
npm test          # state machine and controller, against a fake RemNote
npm run check-types
```

`test/fake-remnote.ts` imitates the queue, events, settings and storage. It is not RemNote.

## Not yet checked inside RemNote

The code compiles against `@remnote/plugin-sdk` 0.0.46 and the logic is tested, but these points depend on RemNote's behaviour and were not confirmed in the app:

- **How the two widget locations look.** If the bar is cut off or leaves a gap, change `WIDGETS` in `src/widgets/index.tsx` (the bar is a fixed 28px tall), or switch to the toolbar position.
- **Permission level for rating.** The manifest asks for `All` / `Read`. If the third mode shows "Card Timer couldn't rate this card", change `level` to `ReadCreateModify` in `public/manifest.json` and reload the plugin.
- **Clicks on the timer.** A click reaches the controller through a session-storage change event. If clicking does nothing, the two Omnibar commands do the same job without it.
- **Keyboard focus after a click.** The widget lives in an iframe and tries not to take focus from the queue. If your reveal or rating keys stop responding after you click the timer, click the card once.
- **Event timing.** RemNote does not document the order or payload of its queue events. The controller re-reads the queue after each one instead of trusting them, so a difference should cost a fraction of a second, not a wrong action.
- **Multi-step answers and type-in-answer cards.** The plugin calls `showAnswer()` once and treats the card as revealed.
- **Mobile.** `enableOnMobile` is `false`. Set it to `true` once the desktop version behaves.

## Credits

Build setup adapted from RemNote's [plugin template](https://github.com/remnoteio/remnote-plugin-template-react) (MIT, see `LICENSE`).
