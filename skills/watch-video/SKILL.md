---
name: watch-video
description: Use for every question about a video file - is anything wrong with it, can it be posted, what happens in it, why does it stutter, how is this reference cut - and after rendering or editing one yourself. Do this instead of ffprobe, blackdetect or a few single frames, they miss most faults. Goes through every picture, finds black starts, lost and doubled pictures, frozen moments, flicker, cuts and export mistakes, and lays the video out on one sheet with times that Claude can look at.
allowed-tools: Bash(node *watch.mjs *), Read
---

# Watch a video

You cannot open a video, but you can read pictures. A few pictures chosen by hand miss what happens between them. This tool goes through every single one.

## 1. Overview

```
node "${CLAUDE_SKILL_DIR}/scripts/watch.mjs" video.mp4
```

It needs Node 22 and ffmpeg. Read the sheet it prints:

- Pictures run from left to right, with their time below. A red time comes right after a cut.
- The bars at the bottom show how much moves at each moment. Red lines are cuts. A hill that rises fast and falls slowly is a movement that eases out, a flat block is one with constant speed.

`--from 4 --to 9` looks at one part in more detail, `--pictures 48` shows more.

## 2. Look closely

One moment, picture by picture, for easing, transitions and mistakes:

```
node "${CLAUDE_SKILL_DIR}/scripts/watch.mjs" video.mp4 --at 3.2 --frames 12
```

The numbers say how much changed from one picture to the next. Look at every time the overview names before you repeat its claim.

## 3. Judge

- `stutter`, `doubled`: pictures were lost while recording. Record again, or use the film-page skill if the video comes from a web page.
- `black-start`: a mistake on social platforms, where the first picture is the preview. Fine in a film that fades in.
- `flicker`: more than three flashes a second can trigger seizures. Slow it down or make it weaker. Before a video goes to television or a large audience, it needs a proper test.
- `pixel-format`: export again with `-pix_fmt yuv420p`.
- `flash`, `short-shot`, `still`, `bars`: often on purpose. Look first.
- A sudden change inside a scene, such as a screen that switches on, is listed like a cut.

Soft transitions are not listed as cuts. Find them on the sheet.

## 4. Report

Give times in seconds. Separate what you saw in the pictures from what you conclude. You did not hear the sound: use the check-sound skill on the same file, its line `starts` shows whether sounds fit the cuts.

A reference is there to learn from. Describe its rhythm and its principles, do not rebuild it shot by shot.
