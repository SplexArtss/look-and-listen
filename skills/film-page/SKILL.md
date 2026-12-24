---
name: film-page
description: Turns a web page into a video file (MP4, WebM or GIF) in which every picture is exact, even if the page is too heavy to play smoothly. Use for motion design made with HTML, CSS, canvas, WebGL or GSAP, and for promo clips, reels, product demos with clicks and scrolling, README GIFs, or when a screen recording stutters.
allowed-tools: Bash(node *film.mjs *), Read
---

# Film a page

A screen recording drops pictures when the page is busy. This tool stops the clock of the page, moves it on by exactly one picture, takes a photo, and repeats. The page may need a second per picture, the film is smooth anyway.

## 1. Draft first

```
node "${CLAUDE_SKILL_DIR}/scripts/film.mjs" <url | file.html | folder> --seconds 8 --draft --out draft.mp4
```

It needs Node 22, ffmpeg and an installed Chrome, Edge or Chromium. No npm install, and nothing has to be added to the page.

Read the sheet it prints, twelve moments with their times. Is everything there that should be, is text inside the picture, does the film start and end well? Fix the page, draft again.

## 2. Then the real one

```
node "${CLAUDE_SKILL_DIR}/scripts/film.mjs" page.html --seconds 8 --size 1920x1080 --fps 60 --out film.mp4
```

| Option | When |
| --- | --- |
| `--size 1080x1920` | Reels, Shorts, TikTok. The page has to have a layout for it. |
| `--size 390x844 --scale 3` | The phone layout, sharp. |
| `--do "1.5 click #play"` | Something a visitor does, with the time in seconds. `click text=Start` finds a button by its words. Also `hover .card`, `scroll 900 1.5`, `scroll #prices 1.5`, `type #name Anna`, `key Escape`. Repeat the option. |
| `--pointer` | Show a mouse pointer that travels to clicks and hovers. |
| `--from 2` | Leave out the first two seconds. |
| `--sound music.wav` | Put this sound under the film. |
| `--root folder` | The page loads files from outside its own folder. |

## 3. Look again

Read the new sheet. A line `nothing moves from … to …` is fine at the end and usually a mistake in the middle. `no-picture` names an image that stayed empty.

## What it cannot do

- It films pictures only. Sound the page makes itself is not in the film.
- Animations inside iframes from other sites, and in workers, run on their own clock.
- While something loads, the film waits. But maps, live feeds and other data from outside can differ from one film to the next.
- Chance is the same in every film, because `Math.random` starts from a fixed number.

Only film pages that belong to the user or that they may use.
