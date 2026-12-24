# Look and listen

Claude builds pages it has never seen and sounds it has never heard. "Looks good" then means that the code looks good.

This plugin for Claude Code adds four skills. Each one brings a tool that opens the result, measures it and hands Claude pictures to look at.

| Skill | What it does | Needs |
| --- | --- | --- |
| **check-page** | Opens a page in four sizes, clicks everything, and finds what is broken: buttons that do nothing or are covered, cut or unreadable text, sideways scrolling, dead links, missing focus, motion that ignores the visitor's settings | Chrome, Edge or Chromium |
| **check-sound** | Reads audio and video files, or records what a page plays. Finds clicks, clipping, dropouts, bad loops and wrong loudness, and draws the sound | Chrome, Edge or Chromium |
| **watch-video** | Goes through every picture of a video. Finds cuts, black and frozen moments, lost pictures and dangerous flicker, and lays the film out on one sheet | ffmpeg |
| **film-page** | Turns a web page into a video. It stops the clock of the page and photographs picture by picture, so nothing stutters | Chrome, Edge or Chromium, and ffmpeg |

They run with Node 22 or newer. There is nothing to `npm install` and no account.

## Install

In Claude Code:

```
/plugin marketplace add SplexArtss/look-and-listen
/plugin install look-and-listen@look-and-listen
```

Then work as usual. Claude picks the skill that fits. Things you can ask:

- "This page goes live today. Check it and fix what is broken."
- "The click sound in my game crackles. Find out why."
- "Is anything wrong with this video? It is supposed to go on Instagram."
- "Make an 8 second video of this page. After two seconds somebody clicks Start."

You can also call a skill yourself, for example with `/look-and-listen:check-page`.

## What Claude gets to see

A sound file with 30 milliseconds missing. The tool marks the gap in red:

![Curve, loudness and frequencies of a sound, with two red lines where a piece is missing](docs/sound.png)

A page ([nachtklang](https://github.com/SplexArtss/nachtklang)), filmed by `film-page` with one command. Clicks, scrolling and the mouse pointer are part of it:

![A night landscape. The pointer clicks on "Play the night", rain begins, the page scrolls down](docs/film.gif)

```
node skills/film-page/scripts/film.mjs page --seconds 6 --size 640x400 --fps 12 --pointer \
  --do "0.9 click #play" --do "3.2 scroll 420 1.2" --out night.gif
```

The tools also work without Claude, `--help` lists the options.

## Does it help?

I let Claude do the same job with and without the plugin and counted. Each time the material had faults I had put in, and a separate script judged the result. The models were Claude Opus 5.6, Claude Sonnet 5.6 and Claude Haiku 5.5, in December 2026.

| Job | Model | Runs | Found with the plugin | Found without | Time with | Time without |
| --- | --- | --- | --- | --- | --- | --- |
| Check a small page, 8 faults | Sonnet | 3 + 3 | 24 of 24 | 24 of 24 | 54 to 72 s | 40 to 60 s |
| Check a larger page, 8 faults | Sonnet | 3 + 3 | 24 of 24 | 23 of 24 | 114 to 347 s | 132 to 187 s |
| Check another page, 8 faults | Haiku | 4 + 4 | **32 of 32** | **22 of 32** | 101 to 215 s | 57 to 84 s |
| Check that same page, 8 faults | Opus | 3 + 3 | 24 of 24 | 23 of 24 | 174 to 230 s | 54 to 61 s |
| Find 6 damaged files among 10 sounds | Sonnet | 3 + 3 | 18 of 18 | 18 of 18 | 71 to 92 s | 93 to 217 s |
| Find 6 damaged files among 10 sounds | Haiku | 3 + 3 | **18 of 18** | **10 of 18** | 24 to 37 s | 171 to 205 s |
| Find 6 damaged files among 10 sounds | Opus | 3 + 3 | 18 of 18 | 18 of 18 | 44 to 52 s | 64 to 84 s |

Nobody called a healthy sound damaged, with or without the plugin.

What this does and does not show:

- The larger models, Opus and Sonnet, hardly need help to find faults. They read the code or write their own analysis, and get there too. With sounds the plugin saves them time.
- The smaller model misses about a third to almost half of the faults on its own, and none with the plugin.
- With Opus, the difference on the page was not the number of faults but the proof. With the plugin it had looked at the finished page in a browser. Without it, all three runs said that they could not open one and asked the user to click through the page.
- Checking a page takes longer with the plugin, because Claude then really opens it. Without it, none of the four runs with the smaller model looked at the page in a browser, and they said so.
- These are few runs, and I chose the faults knowing what the tools can do. In the second row, I had even improved the tool after seeing that page.
- All runs had limited permissions. Some commands were refused, which hurts more without the plugin, because Claude then writes its own scripts. With everything allowed, the distance may be smaller.
- There is no such comparison yet for `watch-video` and `film-page`. They have tests, but no numbers.

## What it cannot do

- It does not know whether something is beautiful. It finds damage, Claude looks at the pictures, and you decide.
- It does not replace a screen reader test, a legal accessibility audit or a certified flicker test.
- It only uses Chromium. Faults that appear only in Safari or Firefox stay hidden.
- It is tested on Windows 11 and on Ubuntu. macOS should work, tell me if it does not.

## What it runs, reads and sends

The plugin consists of four instructions and the scripts next to them. It has no hooks, no background service and no dependencies. Claude Code asks you before a script runs, unless you have allowed it.

- **It starts your installed browser**, invisible and with an empty profile that is deleted afterwards. It never sees your logins, cookies or history.
- **It starts a small web server** for pages from your own computer. Only your computer can reach it, and it stops with the script.
- **It starts ffmpeg and ffprobe**, if you have them, to read and write videos.
- **It writes pictures and recordings** to the temp folder of your computer, or to the folder you name. They stay there until you delete them.
- **It sends nothing to me or anyone else.** There is no tracking. The browser loads the page you name, with everything that page loads itself. `--click` presses buttons only on pages from your own computer, and while it does, no page from any other address is loaded, neither in the window nor in a frame. What a button does in the background, such as calling a service, does happen. `--links` asks each linked address whether it exists, and only if you want it. A page from the internet cannot make it ask addresses in your private network.
- **Claude reads the results.** Pictures and measurements become part of your conversation with Claude, like any file it opens.

`check-page` clicks only on pages from your own computer, because a click on a real page could buy or delete something. For other pages it only looks. `check-sound` and `film-page` click only what they are told to.

Two switches that may surprise you in the code: `check-sound` turns off the content security policy inside its own browser window, because it could not record some pages otherwise. And on a Linux build server the browser runs without its sandbox, because it does not start there with it.

More in [PRIVACY.md](PRIVACY.md).

## Help out

Did a tool complain about something that is fine, or miss something that is broken? A small example is already a full contribution. See [CONTRIBUTING.md](CONTRIBUTING.md).

MIT license.
