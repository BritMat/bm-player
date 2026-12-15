<p align="center">
  <img src="docs/media/hd-flow.gif" width="640" alt="HD Flow, BM Player's fluid visualiser, moving with the music">
</p>

# BM Player

A desktop media player built on [Electron](https://www.electronjs.org), with
[mpv](https://mpv.io) doing the playback. It plays video and music, with
your film folders as a library where each series is kept in order, lyrics
that follow the song and a music visualiser in ten styles, MilkDrop
among them. It has an image gallery with image tools, PDF tools, TV
(IPTV), a few games, and a Tools tab with 100 small tools for video,
sound, pictures and files, all done on your computer. The sound goes as far as
hi-res and bit-perfect output, a parametric equaliser, room correction and
headphone surround for films. There are 19 themes, scenes for the home
screen, a 3D fox with four friends, and a plugin system. There is an
Android app too (a preview): the phone's music with the same visualiser,
lyrics and themes, its videos played by mpv as on the desktop, TV with
a guide, and the Tools tab.

[![CI](https://github.com/BritMat/bm-player/actions/workflows/ci.yml/badge.svg)](https://github.com/BritMat/bm-player/actions/workflows/ci.yml)
![license](https://img.shields.io/badge/license-MIT-green)

## A look at it

<table>
  <tr>
    <td width="50%"><img src="docs/media/home.jpg" alt="The home screen, with the fox"><br><sub>The home screen</sub></td>
    <td width="50%"><img src="docs/media/hd-flow.jpg" alt="The HD Flow visualiser"><br><sub>HD Flow: a fluid stirred by the music, in neon lines</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/neon.jpg" alt="The Neon visualiser"><br><sub>Neon: lanterns trailing lines of light</sub></td>
    <td><img src="docs/media/bubbles.jpg" alt="The Bubbles visualiser"><br><sub>Bubbles: they swell on the beat</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/milkdrop.jpg" alt="The MilkDrop visualiser"><br><sub>MilkDrop: the classic presets</sub></td>
    <td><img src="docs/media/smoke.jpg" alt="The Smoke visualiser"><br><sub>Smoke</sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/media/themes.jpg" alt="Four of the themes: Ocean, Forest, Sakura and Cyberpunk"><br><sub>Four of the 19 themes: Ocean, Forest, Sakura and Cyberpunk, each with a scene of its own</sub></td>
  </tr>
</table>

Every picture here is the app itself, drawing to a test track.

## Download

Get the latest version from the **[Releases page](https://github.com/BritMat/bm-player/releases)**.
You only need one file.

**Windows (64-bit):** `BM-Player-Setup-<version>-x64.exe`. While it installs,
it downloads mpv from mpv's Windows builds on GitHub and checks it against the
build tested for that release, so it needs an internet connection. The
installer is not code-signed yet, so Windows SmartScreen may warn: choose
**More info**, then **Run anyway**.

**BM Player Lite (Windows, 64-bit):** `BM-Player-Lite-Setup-<version>-x64.exe`.
A lighter version for older or low-spec PCs, with simpler visuals, one window,
and the picture above a fixed control bar. It installs alongside the full
version.

**Linux (64-bit):** on Ubuntu or Debian, install
`BM-Player-<version>-amd64.deb` with `sudo apt install ./BM-Player-<version>-amd64.deb`,
which installs mpv too. On other distributions, install mpv from your package
manager, then make `BM-Player-<version>-x86_64.AppImage` executable and run it.

**macOS (experimental):** `BM-Player-<version>-arm64.dmg` for Apple Silicon,
`BM-Player-<version>-x64.dmg` for Intel. Install mpv first with
`brew install mpv`. The app is not notarized by Apple, so the first time,
open System Settings, Privacy & Security, and choose **Open Anyway**. Video
playback has not been tested on a Mac yet.

**Android (preview):** `BM-Player-<version>-android.apk` (about 30 MB), one
file for any phone or tablet with Android 7.0 or newer, 32-bit or 64-bit
(ARM, which is nearly every phone). Open it on the phone and allow your
browser or file manager to install apps when Android asks. Android may also
say the app is not from the Play Store: choose **Install anyway**. A newer
APK installs over the old one and keeps your settings. From 3.44.0 the app
updates itself: it looks here once a day, and when there is a newer APK,
**Update** on Home or in Settings downloads it, checks it and installs it,
with Android asking first.

The `latest.yml`, `latest-linux.yml` and `.blockmap` files on a release are
read by BM Player's built-in updater. You don't need to download them.

## What it does

- Plays video with mpv: subtitles, audio tracks, chapters, A-B loop,
  screenshots, playback speed, an equalizer, and resume where you left off.
- A picture of the film above the seek bar where the pointer is, and a drag
  on the seek bar moves the film as it goes.
- The picture's brightness, contrast, saturation, gamma and hue, zoom
  (Alt and + or -), moving a zoomed picture (Alt and the arrows), and
  filling the screen with the edges cut, in Video, Picture. The colours stay
  from film to film.
- Sound: night mode (quiet voices up, loud bangs down), mono or one ear
  only or the two swapped, and a boost to 150% or 200%, beside the
  equalizer. They work for films and for music alike.
- Sound modes, one tap each: **Slowed + reverb**, **Nightcore**, **8D**
  (the sound going round your head), **Bass boost**, **Vocal remover**,
  **Concert hall**, **Lo-fi** and **Wider stereo**. Slowed and Nightcore
  play songs slower or faster with the pitch following, as a record would.
  **Clear voice** brings the words of a film forward over the music and the
  bangs, and a preamp sets the whole sound up or down before the
  equalizer. All of it sounds the same in films and in songs (the two are
  played by different engines, and a check holds them to each other).
- A second subtitle at the top of the picture, in Subtitle: two languages
  at once.
- A sleep timer (Playback, Sleep Timer): playing stops after 15 minutes to
  2 hours, or at the end of the film or song, with the sound fading out
  first.
- If mpv stops by itself, it is started again and the film carries on from
  where it was. A song whose stream breaks partway is picked up again from
  the same second, and only a song that will not play at all (a broken or
  missing file) is passed over to the next one.
- Subtitles in any font on your computer, in the colour you choose, with a
  thin outline, a soft shadow, a see-through box or nothing round the
  letters.
- Turns the picture a quarter at a time (Ctrl+R, and Ctrl+Shift+R the other
  way) and mirrors it (Ctrl+M), for a phone video filmed on its side or a
  selfie camera. Each new file starts straight.
- Full screen on the whole screen, with F, F11 or a double-click on the
  picture. The controls and the pointer leave while the pointer is still.
- A music library laid out as a table: columns that sort when you press
  their heads, the artist under each title and the album beside it, and a
  head with the folder's covers, how many songs and how long they run, Play
  and Shuffle, with the visualizer playing behind it. Tag reading, playlists
  (including M3U), grouping by album, and its own playback speed (0.25x to
  3x, the pitch kept).
- Lyrics that follow the song, with the line being sung lit, in Now Playing
  and over the visualizer. They come from a .lrc, .srt or .vtt file beside
  the song, then the song's own tags, then [LRCLIB](https://lrclib.net)
  online. Only the artist, title, album and length are sent, each answer is
  kept so a song is looked up once, and looking online can be switched off.
  Where none are found you can search and choose, load a file (or drop one
  on the lyrics), and move the timing earlier or later.
- Photo tools (3.72.0). Nineteen more tools in the Tools tab, all drawn
  on your computer, so they work on the phone too: photo filters (grey,
  sepia, duotone, posterise, a vignette, film grain, sharpen, gamma, the hue
  turned and more, one on another), art effects (a pencil sketch, halftone
  dots, emboss, edges, pixel art), ASCII art, parts of a picture hidden
  under a blur, big pixels or a black box, a plain background taken off
  (white or one colour, a green screen, or the paper behind a signature),
  a picture as colour blind eyes see it, and all of a photo's details with
  its place. Then words on a picture for a meme or a caption, a watermark
  on many pictures at once, borders, round corners, an instant-photo frame
  and a circle for a profile picture, pictures joined side by side or one
  under another for a long screenshot, one cut into tiles, a sheet of many,
  two compared with a slider, a screenshot in a browser, a Mac or Windows
  window, a phone or a laptop, icons and favicons as ICO and PNG at every
  size a site or an app needs, SVG files tidied, looked into and turned
  into PNG, and many pictures turned or cropped at once. Fit to a social
  size has the X header, a LinkedIn post and the YouTube banner. The Images
  tab's Edit menu has them for the picture you are looking at. Taking off
  a background that is not plain, with a model, comes later. Also: Home's
  words are shaded over the bright Crow Field, the next episode's card
  names an untitled episode by its number, and the app uses less power
  (see the battery saver below).
- Films and series (3.71.0). A Films tab beside Music: add the folders
  where your films and series are kept and they become a library. Series
  are found from their files' names (S01E02, 1x02, a "Season 2" folder, or
  a folder of numbered files) and put in order season by season, a frame
  from a little way into each film is its picture, and Continue watching
  sits at the top, with what you stopped part of the way through and the
  next episode of a show you finished one of. It is on Home too, over the
  recent files. A film or an episode counts as watched once it is played to
  92%, to its credits or to the next episode's card, and can be marked by
  hand. At an episode's credits, or 15 seconds before its end, a card
  offers the next one and plays it after 10 seconds unless you say Not
  now, also when the episode was opened on its own from a folder. Where a
  file has chapters they show as marks on the seek bar and in a Chapters
  panel with a picture of each, and an opening, a recap or the credits
  get a Skip button while they play. The playlist panel was rebuilt: drag
  a file to another place (or press Alt and an arrow key), add a whole
  folder in order, open and save .m3u playlists, and take files out. Media,
  Play a Folder does the same from the menu. Home has a new scene, the
  Crow Field: a half-cut wheat field at golden hour, with hay bales, a
  fence, an old oak and a scarecrow, where crows walk, peck and call and
  fly up when you tap near them or shake the scarecrow, and creep back for
  grain when you hold still; morning or evening, with or without wind, and
  a gust through the crop on each beat of the music. The new Harvest theme
  takes its colours and has it as its own Home. On the phone, the Videos
  tab has Shows, each with its episodes in order, and an episode plays on
  to the next one wherever it was opened from.
- Sound and video tools (3.70.0). Thirteen more tools in the Tools tab,
  which now has Video and Sound as groups of their own. In the app's own
  mpv: change a song's speed, key, tempo or volume, or turn it backwards,
  join videos or songs into one (videos of different shapes are fitted
  with black bars), take the long silences out of a recording or a talk,
  make a sheet of stills from all through a film, and crop a video to a
  square, 9:16 or 16:9, turn or mirror it, and make it faster or slower
  with the sound keeping its key. The sheet reads only the moments it
  shows, so a long film takes seconds. Made in the page, so they work on
  the phone too: a camera for photos and videos, a voice recorder with a
  level meter, a metronome with tap tempo and a click track to save, a
  picture of a song's frequencies, binaural beats, the keypad's phone
  tones with a call's dial, ringing and busy tones, a GIF made from
  pictures, and a GIF's frames saved as pictures. The camera and the
  microphone are only asked for when you turn them on. A phone's video
  now shows the size it plays at, upright, and a WAV the tools write no
  longer ends with the third of a second of silence mpv added.
- TV and Tools on the phone (3.69.0). The phone has a TV tab, off until
  you switch it on in Settings, Tabs. It reads M3U playlists from your TV
  provider's address or a file on the phone, keeps more than one, and has
  the one shown last there at the next start with no network. The
  playlist's XMLTV guide is read on the phone and kept there: each channel
  says what is on now, how far through it is and what comes next, and its
  ⓘ opens the channel's day, any day the guide has, where a programme
  plays live, from its start, or after it has ended where the playlist
  offers catch-up. Channels play in mpv with the user agent and referrer
  the playlist gives them, and their logos can be shown, kept on the phone
  once fetched. The Tools tab comes to the phone too, with the tools that
  work there (pictures, PDFs, files, text, colours and numbers), saving
  into Download/BM Player. Settings, Tabs chooses which tabs the bottom
  bar shows, and with more than six the bar is compact: icons, the name
  only under the tab that is open, and it slides sideways, faded at an
  edge where more tabs wait. The PC lost about 600 lines nothing used,
  among them an "Auto-resume playback" box in Settings that did nothing
  (films carry on where they were left by themselves). A closed side
  panel is no longer laid out with the window, which made the page ready
  about a tenth sooner here.
- Your room and your headphones (3.68.0). A parametric equaliser over the
  fifteen bands, on the PC and the phone: peaks, shelves, low and high
  passes and notches at any frequency and width, with AutoEq's
  ParametricEQ.txt and Equalizer APO files loaded and saved as they are.
  Room and speaker correction: a correction filter's impulse response, a
  WAV as REW and other room tools export it, applied to films and songs by
  convolution, with the sound lowered by as much as it lifts, kept for the
  output it is chosen on. Headphone surround for films: a 5.1 or 7.1 film's
  speakers placed around your head through measurements of a dummy head,
  in place of a flat mix to two. The PDF tab has PDF tools for the PDF that
  is open, edits included, and the Images tab has the image tools under
  Edit, for the picture shown or the folder's pictures. They stay in the
  Tools tab too. The fox's friends are cuter: rounder faces, bigger eyes,
  pink cheeks, and the panda's patches round and soft. The app starts
  quicker, and the friend's picker shows only with the friend.
- Tools, and the fox's friends (3.67.0). A Tools tab with 68 small tools,
  all done on your computer: convert, compress, cut or mute a video, take
  the sound out of it, convert, trim or even out a song, make a GIF, save
  frames, see what a media file holds, write a film's subtitles to an .srt
  with whisper.cpp, and record the screen, all through the app's own mpv.
  Images converted, resized, cropped, adjusted, fitted to social sizes and
  cleaned of their location and camera details; PDFs merged, split, turned,
  made lighter, read as text and turned into pictures; checksums, ZIP files
  and files locked with a password; JSON, CSV, YAML, regular expressions,
  diffs, Markdown and other text tools; colour converting and contrast; QR
  codes, barcodes, passwords and two-factor codes; and calculators. A
  converted file goes next to the one it came from, under a new name. The
  fox has friends: a puppy, a kitten, a bunny and a panda, made the same
  low-poly way and played with the same way, chosen under it, on the PC and
  the phone. A blind box gives one at random, now and then in a rare
  colourway, and keeps what it gave. Bit-perfect now reads the sound
  device's answers right with newer mpv, and Aurora Lake no longer stands
  still when you go back to it.
- Hi-res from end to end (3.66.0). Bit-perfect songs show what the sound
  device was asked for and what it took, so a 24-bit song that goes out at
  16 bits says so and why. The volume slider moves the device's own volume
  where it has one, so turning down keeps the song bit-perfect. Hi-res with
  effects keeps the equalizer, headphone correction and crossfeed on a
  bit-perfect song, at its own rate. Where mpv has to change the rate it
  uses SoX's resampler when it has it, and where bits are lost it adds
  dither. DSD files (DSF and DFF), WavPack and AIFF play, DSD turned into
  PCM. Each song shows its format, depth and rate after the artist and on
  Now Playing, and a Hi-res list gathers the hi-res ones. With songs made
  equally loud, the library's loudness is measured ahead in the background,
  so a song is levelled the first time it plays and an album without tags
  is levelled as one. On the phone, hi-res songs play through Android's
  AAudio at their own depth and rate (mpv's other output took them down to
  16-bit and 48 kHz), a USB DAC on Android 14 runs at each song's rate, and
  bit-perfect with Pure where the phone offers it, and headphone correction
  from OPRA is there too.
- The TV guide, and no more freezes (3.65.0). With a playlist that names
  its XMLTV guide (or a guide address you give), each channel's row shows
  what is on now, how far through it is and what comes next, and Guide
  shows the day as a grid you can scroll through, with the days the guide
  covers. A programme's card says what it is. The one on now plays live,
  and where the playlist offers catch-up a past programme plays from its
  start. More than one playlist is kept and chosen from the TV tab, and
  channel logos are kept on the computer, so they show at once and
  offline. Changing the Home scene and maximising or restoring the window
  no longer stops the picture for seconds: the 3D scenes share one graphics
  context and build their shaders once. On a weaker graphics card a 3D
  scene draws at a smaller size while its frames come late.
- The visualisers in 3D (3.64.0). Range, Bubbles and Tunnel (Wave, Bubbles
  and Neon before) are drawn in 3D by the graphics card, and Orb is new.
  The Song's Range flies along a valley over a sea of cloud between
  mountains the music raises, lit by alpenglow. Glass bubbles rise through
  soft lights and bend them, more and larger as the music is louder, and
  pop on the beat. The Neon tunnel flies through glowing rings that pulse
  and twist with the beat. The Liquid orb is a drop of coloured chrome that
  ripples, swells and spins with the music. Each takes the colour setting,
  draws at a size that keeps it smooth on the machine, and rests in
  silence. Lite, the Low setting and machines without a graphics card keep
  the flat versions.
- The geometric fox (3.63.0). The fox on Home is a new 3D model in the
  polygon-art style, made to be charming: about a thousand flat facets in
  warm orange and cream, a big round head, big shiny eyes, a button nose
  with a small smile, soft pink-lined ears, fluffy cheeks and a white bib.
  It moves, reacts, is petted and dozes as before, wears its hat in Snow,
  and Lite draws the same fox flat.
- The scenes in 3D (3.62.3). Aurora Lake, the Koi Pond and Jellyfish Drift
  are drawn on the graphics card, as Above the Clouds is. Aurora Lake has
  curtains of light with a sharp lower edge and rays, held upside down in
  the lake below snowy peaks lit by the moon. The Koi Pond is at night,
  under the moon and a stone lantern on the bank, with round koi casting
  shadows on the stones and petals falling from a tree. In Jellyfish Drift
  the bells are clear and glow at their edges, with what is inside showing
  through, and the tentacles trail as they swim. Their options and taps are
  as before. A scene shows a plain picture while the graphics card gets
  ready, so the app never waits for it, and a computer or phone without
  WebGL2 gets the hand-drawn scenes. The Butterfly Garden is gone.
- The phone (3.61.0). On Android the songs now play in mpv, in Android
  itself, not in the app's page: they go on unbroken with the screen off,
  another app in front or on Bluetooth headphones, where before they could
  break up, jump ahead or skip. mpv opens the next song before it is needed
  and goes into it with no gap, and the notification, the lock screen and
  the headset work it directly. The equaliser, the sound modes and the
  visualisers work as before. The Modern themes are made for the phone's
  small screen: the sky on Home with the time in it and the song low over
  the clouds, the fox as one of the ways to play, and the lists, tabs and
  Settings ruled rather than boxed. And the phone has the Games tab.
- Modern (3.60.0). Two new themes, Modern and Modern Dawn, with a Home
  that is a 3D scene drawn on the graphics card: peaks over a sea of
  cloud, the light following the clock from first light to night, and the
  clouds rising and settling with the music. The clock stands in the sky,
  the song that is playing sits low in the cloud with its buttons, and the
  sections are a numbered index. The same scene comes in three other looks:
  a black and white print (Modern Dawn's, in a white mount), a screen print
  with the clock behind the peaks, and The Song's Range, where the main
  ridge is the shape of the song playing, lit up to where it has played. A
  click on the ridge moves the song there. Any theme can show the scene
  (Above the Clouds, in the scene menu). With a scene on, Home shows the
  scene alone and the fox has a mode of its own.
- Studio everywhere (3.55.0). Stage and Daylight, the other two looks from
  the Studio round, are themes now. Stage is warm and dark, with the
  sections as tabs along the top and the lyrics large. Daylight is light and
  plain, with a wide rail that has each name beside its icon. Both are calm,
  with no moving background. The phone has them too, and the Studio look:
  the albums as tiles over the songs and a round play button in the bar.
  The app is ready sooner with the full visuals, because the fluid and the
  fox no longer make it wait while their shaders compile.
- Bluetooth headsets on the phone (3.55.1). Songs on a neckband could sound
  muffled, like a phone call. The app now notices when the sound's way out
  changes (a headset on or off, its call channel, a call) and opens its
  sound again for it. When the phone's web engine reports a call's rate,
  songs play without the equaliser and the visualiser, at their own rate,
  until that changes. Each change is written to the app's log, and the log
  is shared newest first, so a share that gets cut short keeps today's lines.
- Better pictures, songs that flow, hi-fi sound and subtitles from the
  audio (3.59.0, which takes in the plan's 3.56, 3.57 and 3.58).
  - Picture quality in Video, Picture: Fast, Balanced or High scaling,
    smooth motion, and how HDR is shown. Where the sound goes, in the sound
    panel, for films and songs alike. Each film keeps its audio and
    subtitle tracks, their delays and its zoom, and the next episode of a
    series takes the same tracks.
  - Songs play gapless (a check measures no silence between them) or
    crossfade over 1 to 12 seconds. The next track of the same album runs
    on without a crossfade. Even loudness levels songs from their
    ReplayGain tags, or from what the app measured the last time they
    played.
  - Smart lists at the top of the library: Most played, Recently added and
    Never played. A song counts as played once half of it is heard.
  - The equalizer has fifteen bands, drawn as a curve over the music as it
    plays: drag a dot, or draw across it. Curves can be saved under a name
    and tied to an output, so plugging in headphones brings their curve.
    The key moves up or down a semitone at a time with the speed kept, and
    a voice changer has Chipmunk, Deep, Robot, Alien, Echo and Old radio.
  - Lyrics light each word as it is sung, from the lyrics' own word times
    or guessed from the length of each word. A song's lyrics can be timed
    by tapping along, and saved beside it as a .lrc.
  - Hi-fi: no clipping (the sound lowered by as much as the equalizer lifts
    it, and a limiter that catches peaks between samples too), crossfeed
    for headphones, headphone correction from the OPRA database, and
    bit-perfect songs played by mpv with the device to itself. The sound
    panel shows the signal path from the file to the device.
  - Subtitles from the audio (Subtitle, From the Audio): a film's speech
    written out by whisper.cpp on this computer, ahead of where the film
    is, and kept for the film. It can translate into English. whisper.cpp
    and a model (75 to 466 MB) are fetched the first time. On a Mac it
    needs Homebrew's whisper-cpp.
  - Two new scenes for Home: Butterfly Garden and Koi Pond.
  - On the phone: gapless and crossfade, the fifteen bands with the curve
    and saved presets, the key and the voices, Pure (songs straight to
    Android at their own rate), no clipping, crossfeed and both new scenes.
- Lyrics for songs saved from video sites, and a Visualiser button (3.54.0).
  A song named as a video is ("Song | Singers | Cover") is looked up by the
  song's own name, and the search box does the same when all the words find
  nothing. Where nothing is found, Look on YouTube reads a video's captions
  for that one song. The Music tab has a Visualiser button by the folder's
  name and in the bar: the full visualiser was there before, but only
  behind the Video tab while a song played.
- A Games tab (3.53.0). Five small games made for BM Player (Trail, Bricks,
  Merge, Mines, Pairs), each fetched the first time you want it and kept in
  its own folder, so the app itself stays light. Your own Game Boy Advance
  games play in mGBA, fetched the first time too: no game comes with the
  app. Sixteen games by other people under open licences are there to
  fetch as well: chess, checkers, Go, Reversi, dominoes, two solitaires,
  sudoku, pool, mini golf and more from Frank Force's LittleJS Arcade, and
  Jack Rugile's Radius Raid. And a folder of your own HTML games is listed
  and played. Every game
  runs apart from the app, in a frame with no way to the app's files or to
  the internet, and nothing of the tab is loaded until you open it.
- TV that keeps up with long playlists (3.52.0). Every channel of a playlist
  can be scrolled to, however long it is: only the rows in view are drawn.
  The playlist is fetched by the app, kept for the next start, and read
  again by itself when a web one is more than six hours old. If it cannot be
  read, the channels you had stay. Favourites and Recent are lists of their
  own beside the groups, Next and Previous change channel, and a channel
  that drops is tried again up to six times. A channel's own user agent and
  referrer in the playlist are used. Logos can be switched on: each is
  fetched from the address the playlist gives for it.
- The Studio look (3.51.0). The rail names each section under its icon. In
  Music the player is one bar along the bottom, with Up next and Lyrics in a
  panel beside the songs that opens and closes, and the folder's albums as a
  row of tiles: press one to see only its songs. Themes open from one button
  in the top bar, six first and the rest under More.
- Lyrics that stay. Lyrics found online are saved on the computer, so the
  song has them again without a connection. When LRCLIB cannot be reached
  the song is looked for again by itself once the connection is back, and
  Try again asks at once. Refresh asks again for lyrics already shown, which
  stay on screen if LRCLIB cannot be reached. Save as .lrc writes them
  beside the song. Preferences, Lyrics shows how many songs have lyrics
  saved, clears them, and has Save all, which looks up every song in your
  music folders one at a time and saves what it finds.
- Lyrics in English letters as they sound: a Hindi, Malayalam, Tamil,
  Telugu, Kannada, Bengali, Punjabi, Gujarati, Odia, Korean, Russian,
  Ukrainian or Greek song's words written out for reading along, under the
  original lines or instead of them (Original, English letters, Both, above
  the lyrics).
- Subtitles from the web: Subtitle, Search Online opens opensubtitles.com
  with the film's name filled in, and the file you download loads with
  Load a subtitle file. OpenSubtitles closed the free search the app used
  in 2026.
- Optionally, lyrics from the captions of a YouTube video of the same song
  and length, through [yt-dlp](https://github.com/yt-dlp/yt-dlp), which is
  downloaded from its own releases the first time you turn this on (about
  18 MB) and checked against its published checksum. Off by default:
  YouTube's terms do not allow tools like it, and captions made by speech
  recognition are often wrong.
- An image gallery, PDF tools and IPTV.
- Picture-in-picture, in a small window that stays on top.
- 19 themes: Modern and Modern Dawn (3.60.0), Harvest (3.71.0, with the Crow Field as its Home), Stage and Daylight, four standard ones (Dark, Light, Dracula and Snow), Flow (a flowing
  fluid of light whose colours, intensity, size, swirl and trails you can set), and
  nine artistic ones, each with an animated scene of its own: ocean light and
  bubbles, forest fireflies, city lights in neon rain, falling cherry blossom, and
  more. And a 3D fox, with a puppy, a kitten, a bunny and a panda as friends.
- Keyboard shortcuts for nearly everything: press ? (or F1) in the app for the list.
- Pro or Lite, switched with one press of the button by the window controls.
- An audio visualiser that shows the music as it plays, its real frequencies
  and its beat, in ten styles, among them HD Flow (a fluid stirred by the
  music, and by your pointer, drawn as neon lines in the screen's own pixels),
  MilkDrop (61 of the classic presets through butterchurn, with a browser
  that shows a picture of each, favourites and a shuffle), Tunnel, Orb,
  Bubbles and Smoke, with the album art in Radial's middle, and settings for
  its style, colours, sensitivity and bars. The heavier styles step their
  quality down by themselves on a machine that cannot keep up. And subtitles
  in the font and colour you choose.
- Plugins: themes and scripts you add yourself (see below).
- Lite mode for weak hardware: lighter visuals, switched on automatically on
  low-spec machines and available as a setting in any build.
- A battery saver: on battery power the visualiser and the animated
  backgrounds draw at 30 frames a second instead of 72. The home screen's
  background draws at 30 a second too after 20 seconds untouched, and rests
  when nothing plays and no one is there. A visualiser style or background
  that is put away gives its graphics memory back after half a minute or so
  (about 75 MB, measured, once the visualiser has been used), and builds it
  again when it is shown. A Home scene does the same after a minute out of
  sight. The page is told the playing time 25 times a second at most, which
  about halves what it does while a film plays, and the drawing loops sleep
  between the frames they draw rather than waking at every refresh of the
  screen.
- The music's sound engine starts with the first song, not with the app, and
  rests ten seconds after the music pauses or stops. An app opened for a
  film no longer runs one (Chromium's sound process, 69 MB measured on
  Linux, waits until a song plays). While it plays a stream, mpv keeps at
  most 64 MB ahead and 32 MB behind in memory (its own defaults are 150 and
  50).
- Play on the home screen, the same as on the phone. The fox reacts where
  you touch it: boop its nose and it may sneeze, tap an ear and it flicks,
  stroke its head and it purrs, tickle its chin and it giggles, leave it
  alone and it yawns and dozes off. Press **Talk to the fox** and it repeats
  what you say in a high little voice (the sound stays on your computer).
  **Flow** turns the background into a fluid simulator to draw in, with its
  own colours, swirl, glow, neon lines and more, and **Fruit** is a fruit
  slicing game whose juice pours into the fluid. Nothing of it runs until
  you use it.
- A scene of its own behind the fox, chosen at the top left of the home
  screen instead of the theme's background, each drawn in 3D:
  **Aurora Lake**, the northern lights over a mountain lake that holds the
  sky. Tap the sky for a new star and the lake for ripples. Shooting stars
  now and then, and the lights brighten with the music, green, violet or
  both. Or **Jellyfish Drift**: moon jellies, sea nettles and comb jellies
  in deep water, their bells pulsing in time with the music. Rest the
  pointer and they drift to its light, tap the water to send a current,
  natural colours or glowing. Or the **Koi Pond** at night, with petals,
  food to give the fish, and koi that swim round with the music. Or the
  **Crow Field** (3.71.0, drawn by hand): crows in a half-cut wheat field at
  golden hour, which fly up from a tap or a shaken scarecrow and creep back
  for grain when you hold still, morning or evening. A scene rests when the home screen is out of sight or a film plays, and
  in Lite it is a still picture that moves for a moment when you touch it.
- The app's windows run in Chromium's sandbox, as web pages in a browser do,
  and stay on the app: a link or a stray dropped file can no longer replace
  the player. Measured on Linux, the sandbox costs no frames.
- Music tags are read with an up-to-date reader: the known ways a broken
  music file could freeze or close the app while its tags were read are
  fixed.
- Favourites on the home screen: the star on a recent file, on a song in the
  music library, or in the right-click menu for what is playing keeps it in
  a row of its own. Preferences, Home screen, shows or hides the Recent and
  Favourites rows, and so does the Hide button on each.
- In the music's full screen visualiser, the title bar and the menus fade
  with the controls after a few seconds, as they do over a film, and come
  back when the mouse moves.

## On Android

The Android app is a preview: it has been checked in a browser laid out as a
phone, and its own testing happens on real phones. What it does:

- Your music, from Android's own list of it: songs, albums, artists and
  folders, with search and sort. Voice notes, recordings and ringtones are
  left out unless you ask for every audio file. A long library stays quick:
  only the rows on screen are drawn.
- Plays on behind other apps and with the screen off, with the controls in
  the notification, on the lock screen, and on wired and Bluetooth
  headphones. Since 3.61.0 the songs play in mpv, in Android itself, so
  nothing in the app's page can hold them up: one song goes into the next
  with no gap, a call pauses the music and it plays on after, and it pauses
  when headphones are pulled out or a Bluetooth headset goes. The music
  plays on if Android closes the app's window, and the window shows it
  again when it opens. Settings, Music player can choose the phone's web
  engine instead, which has crossfades.
- Now Playing with the album art, or the visualiser behind the controls: all
  ten styles, MilkDrop with its preset browser, full screen if you like,
  and the line being sung over the picture. With mpv the visualiser hears
  the music through Android, which asks for the microphone permission for
  that the first time (nothing is recorded, and only BM Player's own sound
  is heard).
- A home screen like the desktop's: the fox, **Browse** (a file, your music,
  videos or photos) and **Resume** (the video or the music you left), the
  things you opened last, your favourites (the star on a song, a video, a
  picture or a PDF), and the theme's background behind it all. Settings can
  take the Recent or the Favourites row off Home. Play
  with the fox (tap, stroke, tickle, hold, and **Talk**, and it repeats what
  you say), draw in **Flow**, a full screen fluid simulator with its own
  settings (tilt the phone to pour it), or play **Fruit**, slicing fruit
  with a swipe. The mountains button at the top puts **Aurora Lake** or
  **Jellyfish Drift** behind the fox instead of the theme's background, as
  on the desktop (a still picture that moves when touched, on a phone set
  to Low quality).
- The sound modes, clear voice and night mode, in a Sound sheet for the
  music (Now Playing, More) and for videos (the player's More), and a
  preamp in the equaliser.
- A song whose stream breaks partway carries on from where it stopped
  instead of skipping to the next one, and the app's log says where and why
  it broke.
- Lyrics as on the desktop: a .lrc file beside the song (where Android lets
  the app read it), the words in the song's own tags (MP3, FLAC, Ogg, Opus
  and M4A), then LRCLIB, with search, loading a file, and the timing to
  move. And in English letters, as on the desktop.
- Lyrics saved on the phone for offline, with Try again and Refresh as on
  the desktop, and Share to send the words to another app. Settings, Lyrics
  has the count, Clear, and Save all for every song on the phone.
- Up Next, shuffle and repeat, Play next and Add to queue, a ten-band
  equaliser, the speed with the pitch kept, and the queue kept for next time
  (Settings can turn that off). The X on the music bar, or Close in the
  notification, stops the music and puts the bar away.
- Videos, played by mpv built into the app: MKV, MP4, AVI and the rest, 4K
  and H.265, every audio track, and subtitles in the film or in a file
  beside it (.srt, .ass or .vtt), styled ones included. It uses the phone's
  hardware decoder where it can (HW, HW+ or SW, as you choose). The screen
  turns to suit the film. A file that still will not play can be opened in
  another app from the same screen, and Settings can switch to the phone's
  own web engine instead.
- Every video as a list or a grid, by folder, and the ones you left part
  way, with how far you got under each picture and NEW on the ones not
  opened yet. Each video carries on where you left it.
- The player's controls work as in MX Player: swipe up or down on the left
  for brightness and on the right for volume (past full, a boost to 150%),
  sideways to move through the video, pinch to zoom, hold for double speed,
  double tap to jump ten seconds. A lock, the picture's size (fit, fill,
  stretch, 100%, 16:9, 4:3), the previous and next video of the folder and
  playing on to the next, speed, repeating a part (A-B), a sleep timer, and
  the timing of the subtitles and the sound. The clock and the battery show
  with the controls.
- Turn the picture (in the player's More): straight, a quarter either way or
  upside down, for a video recorded sideways, and the screen follows it.
- Picture-in-picture (Android 8.0 and newer): press Home while a video plays
  and it carries on in a small floating window, with play, pause and a skip
  each way. Closing the small window pauses it.
- Photos: every picture on the phone, or by album, in a viewer with pinch
  and double tap zoom, swipes to the next one, turning, sharing and a
  slideshow.
- Delete and share. Press and hold a picture, a video or a song to choose
  several (taps add more or take them away, Select all takes the whole
  list), then share them to another app at once or delete them from the
  phone. Press and hold an album or a folder to delete it whole, or use the
  bin in the picture viewer, or a song's or a video's menu. From Android 11,
  Android itself asks before anything is deleted, and no permission is
  needed. On Android 10 and older, BM Player asks first. A folder left
  empty stays on the phone from Android 11 on (Android does not let an app
  remove a folder it did not make), but no longer shows in BM Player. What
  is deleted also leaves the favourites, Resume and the queue, and a song
  that was playing gives way to the next.
- A PDF reader (pdf.js): pages that scroll, zoom, find, contents, a dark page
  for night, and each document opens where you left it, password ones
  included.
- The 18 themes, a battery saver, and a log to share if something goes wrong
  (Settings, About). The two Modern themes are made for the phone: the sky
  on Home with the time in it and the song playing low over the clouds,
  Modern Dawn's as a print in a white mount, Spectral and Figtree for the
  type, and the lists, tabs and Settings ruled rather than boxed. With a
  scene on Home, in any theme, the fox steps aside and has a mode of its
  own (Scene, Fox, Flow, Fruit).
- A Games tab, as on the desktop: five games made for BM Player and fifteen
  from Frank Force's LittleJS Arcade (chess, checkers, Go, solitaire, pool
  and more), each fetched the first time and checked before it is kept,
  your own Game Boy Advance games played by mGBA (no game comes with the
  app), and a folder of your own HTML games. A game plays in a window of
  its own with no way to the app or the internet. Games made for a keyboard
  get buttons on the screen, and the GBA player a whole pad.
- Updates from this page. Once a day (Settings can turn it off) the app
  asks GitHub for the list of releases, and shows a card on Home when one
  has a newer APK. Nothing downloads until you choose **Update**. The
  download is checked against GitHub's SHA-256 and against BM Player's own
  signing key before Android's installer gets it, and Android asks you
  before it installs. The first time, Android also asks you to allow BM
  Player to install apps. The check sends GitHub the app's version and
  nothing else.
- "Open with BM Player" for a song, a video, a picture or a PDF in a file
  manager or a chat.

## If something goes wrong

Open the menu, choose **Diagnostics…**, then **Copy report**. It lists
versions, where mpv was found, the graphics features available and recent
errors. Paste it into a
[new issue](https://github.com/BritMat/bm-player/issues) with what you were
doing when it happened.

## Building from source

You need [Node.js](https://nodejs.org) 22.12 or newer, and mpv on your `PATH`
(or its files in `vendor/mpv/`).

```bash
npm ci
npm start              # the app
npm run start:lite     # the one-window Lite layout
npm test               # the automated checks
```

To see whether a change made the app slower or heavier, compare it with
another version's folder on the same machine. It starts both in turn and
compares start-up time, memory, idle CPU and smoothness:

```bash
npm run test:speed -- --ref=../BM-Player-v3.46.0 --runs=3
```

To build installers, generate the icons first, then build for your platform:

```bash
npm run gen-icon
npm run build:win64        # or build:linux, build:mac, build:lite-win64
```

The installers land in `dist/`. GitHub Actions builds and publishes every
release from its version tag (`.github/workflows/ci.yml`).

The Android app builds with the plain Android SDK tools, without Gradle. On
Ubuntu or Debian:

```bash
sudo apt install android-sdk-build-tools dalvik-exchange openjdk-17-jdk-headless
npm run build:android      # dist/BM-Player-<version>-android.apk
npm run test:android       # its page in Chromium, laid out as a phone
```

mpv's libraries for the APK are mpv-android's own release builds: the build
downloads them from mpv-android's GitHub releases once, checks them against
the SHA-256 sums in `android/build-apk.mjs`, and adds them unchanged.

The first build makes a signing key in `android/keystore`. Keep it: Android
only installs an update signed with the same key as the app already there.
The release job signs with the key from the repository's secrets
(`BM_ANDROID_KEYSTORE`, the key file in base64, and
`BM_ANDROID_KEYSTORE_PASSWORD`). Without them, the APK built and checked
with the release is attached to it from the machine the checks ran on, with
the same sign-in Git uses to push.

## Plugins

Press **Folder** in the Plugins panel to open your plugins folder. BM Player
puts a README and two samples there: a theme and a script. Theme styles are
cleaned before use, and a script plugin you add stays switched off until you
approve it, and switches off again if its files change.

## License

MIT, see [LICENSE](LICENSE). The Unbounded and Outfit fonts in `src/fonts` are
bundled under the SIL Open Font License 1.1. PDFs are read with Mozilla's
[pdf.js](https://github.com/mozilla/pdf.js), under the Apache License 2.0
([src/vendor/pdfjs-LICENSE.txt](src/vendor/pdfjs-LICENSE.txt)). mpv is a separate project with its own license,
downloaded from its Windows builds on GitHub or installed from your system's
package manager.

The Android APK also carries mpv and FFmpeg, as built by
[mpv-android](https://github.com/mpv-android/mpv-android) (release
2026-09-17). Together they are under the GNU GPL version 3, so the APK as a
whole is passed on under the GPL too, while BM Player's own code stays MIT.
[android/licenses/NOTICE.txt](android/licenses/NOTICE.txt) lists every
library in them with its licence and where the source code is, and the app
shows the same in Settings, About, Licences.

## Credits

The MilkDrop style uses [butterchurn](https://github.com/jberg/butterchurn) and
[butterchurn-presets](https://github.com/jberg/butterchurn-presets), both MIT
licensed (src/vendor/milkdrop/LICENSE.txt).

Headphone correction uses EQ curves from [OPRA](https://github.com/opra-project/OPRA),
an open database of headphone EQ, under CC BY-SA 4.0. Each curve is shown
with the name of the person or project that made it. Many come from
[AutoEQ](https://github.com/jaakkopasanen/AutoEq) (MIT). OPRA's logo is in
src/vendor/opra with a notice. Subtitles from the audio use
[whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT) and its models,
fetched when first used and not part of BM Player.

The Tools tab makes QR codes with
[qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko
Arase (MIT, src/vendor/qrcode-generator/LICENSE.txt) and reads YAML with
[js-yaml](https://github.com/nodeca/js-yaml) (MIT, src/vendor/js-yaml/LICENSE.txt).
Its passphrases use the EFF's large word list, by the
[Electronic Frontier Foundation](https://www.eff.org/deeplinks/2016/07/new-wordlists-random-passphrases),
under CC BY 3.0 US (src/vendor/eff-wordlist/NOTICE.txt). "QR Code" is a
registered trademark of DENSO WAVE INCORPORATED.

Headphone surround hears each speaker through MIT's KEMAR dummy head:
HRTF Measurements of a KEMAR Dummy-Head Microphone, Bill Gardner and Keith
Martin, MIT Media Lab, 1994, provided free with no restrictions on use
provided the authors are cited. The measurements were read from Aristotel
Digenis's MIT HRTF C Library (MIT licence), as
[libspatialaudio](https://github.com/videolabs/libspatialaudio) carries them,
and made into src/vendor/kemar/kemar-7.1.wav by tools/hrtf/build-hrir.py (see
src/vendor/kemar/README.md).

Online lyrics come from [LRCLIB](https://lrclib.net), a free and open
collection of lyrics. YouTube captions, when turned on, are fetched with
[yt-dlp](https://github.com/yt-dlp/yt-dlp) (Unlicense), downloaded at that
point and not part of BM Player.

The fluid (behind the home screen, and in the Smoke and HD Flow styles) follows
the method of [WebGL Fluid Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation)
by Pavel Dobryakov, MIT licensed (src/vendor/webgl-fluid/LICENSE.txt).
