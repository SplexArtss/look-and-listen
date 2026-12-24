---
name: check-page
description: Opens a web page in a real browser at phone, tablet, laptop and desktop size and finds what is broken - sideways scrolling, cut or overlapping text, covered or dead buttons, script errors, missing images, weak contrast, missing focus styles. Use after building or changing a page, landing page, component or layout, before saying it is done, and when the user says something looks wrong, is hidden, cannot be clicked or breaks on phones.
allowed-tools: Bash(node *check.mjs *), Read
---

# Check a page

Reading code does not show that a button sits under a transparent layer. Look at the page.

## 1. Run it

```
node "${CLAUDE_SKILL_DIR}/scripts/check.mjs" <page>
```

`<page>` is a URL, an HTML file or a folder with an `index.html`. It needs Node 22 and an installed Chrome, Edge or Chromium, nothing else. For frameworks, start the dev server first and pass its address.

| Option | When |
| --- | --- |
| `--click` | Presses every button, each on a fresh page. Only for local pages. Ask first if the local app talks to a real database, mail or payment service. |
| `--links` | Before a page goes live. Asks every linked address whether it exists, which contacts those sites. On a page from the internet, links into the private network are left out. |
| `--sizes phone,1905x945` | Fewer sizes, or the exact window the user has. |
| `--root folder` | The page loads files from outside its own folder (`../` or `/`). |
| `--out folder` | Keeps the pictures in a certain place. |

It exits with 1 if it found errors.

## 2. Look at the pictures

Read every listed picture. The script measures, it has no taste. Look for what it cannot know:

- Is the most important thing visible on the first screen, at every size?
- Does anything look empty, squeezed, misaligned or unfinished?
- Are photos cropped in a bad place? Can text on photos be read?
- Is the phone version designed, or only squashed?

## 3. Judge, then fix

Go through the findings and check each one against the code. **Errors** are nearly always real. **Warnings** can be intended: a button that only plays sound changes nothing on the page. Say so instead of "fixing" it.

Fix the cause, not the symptom. `overflow-x: hidden` on the body does not cure sideways scrolling, it cuts the content off.

Then run it again. A finding is fixed when it no longer appears, not when the code looks right.

## 4. Report

Say what was wrong, what you changed, and what is still unchecked. The script does not cover: Safari and Firefox, real phones, pages behind a login, drawings inside a canvas, how sound is, contrast on pictures and gradients (it prints how many texts that affects).

Never write "tested" for something on that list.
