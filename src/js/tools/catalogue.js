/**
 * Every tool in the Tools tab (v3.67.0): its name, what it does in a line,
 * its group and the words a search finds it by. Each is built by a function
 * of the same id in its module (tools/media.js, tools/text.js...), loaded
 * the first time one of its tools opens. A tool's module is its group's,
 * unless it names its own (mod).
 *
 * app: true for the tools that need the desktop app (they run in mpv or
 * capture the screen); the others run in the page alone and also work on
 * the phone.
 *
 * v3.70.0: Video and Sound are two groups, with the new tools for each;
 * the sound tools made in the page (sound.js) and the GIF tools (gif.js)
 * have modules of their own.
 *
 * v3.72.0: 19 photo tools, in two modules of their own: photo.js for the
 * ones that work on a picture's pixels, picture.js for what is drawn round,
 * over or out of pictures.
 */
export const GROUPS = [
  { id: 'video', name: 'Video', mod: () => import('./media.js') },
  { id: 'sound', name: 'Sound', mod: () => import('./media.js') },
  { id: 'images', name: 'Images', mod: () => import('./images.js') },
  { id: 'pdf', name: 'PDF', mod: () => import('./pdf.js') },
  { id: 'files', name: 'Files', mod: () => import('./files.js') },
  { id: 'text', name: 'Text and code', mod: () => import('./text.js') },
  { id: 'colour', name: 'Colour', mod: () => import('./colour.js') },
  { id: 'make', name: 'Make', mod: () => import('./make.js') },
  { id: 'numbers', name: 'Numbers', mod: () => import('./numbers.js') },
];
const MODS = { sound: () => import('./sound.js'), gif: () => import('./gif.js'), photo: () => import('./photo.js'), picture: () => import('./picture.js') };
/** A tool's module, loaded. */
export const modOf = t => (MODS[t.mod] || GROUPS.find(g => g.id === t.group).mod)();

const T = (group, id, name, blurb, keys = '', o = {}) => ({ group, id, name, blurb, keys, ...o });
export const TOOLS = [
  // video: the app's own mpv does most of the work
  T('video', 'convertVideo', 'Convert a video', 'To MP4, MKV, WebM or MOV, in H.264, H.265, VP9 or AV1, at the size and quality you pick.', 'encoder transcode mp4 mkv webm mov h264 h265 hevc vp9 av1 resize', { app: true }),
  T('video', 'compressVideo', 'Make a video smaller', 'A lighter file for sending: a smaller picture and a lower bitrate.', 'compress shrink size reduce email whatsapp', { app: true }),
  T('video', 'trimVideo', 'Cut a part out of a video', 'Keep the stretch from one time to another as a new video.', 'trim cut clip extract part', { app: true }),
  T('video', 'videoShape', 'Crop, turn and speed up a video', 'To a square, 9:16 or 16:9, a quarter turn or mirrored, faster or slower.', 'crop rotate turn flip mirror speed fast slow motion timelapse aspect square vertical reels', { app: true }),
  T('video', 'joinMedia', 'Join videos or songs', 'Several files one after another, as one video or one song.', 'join merge combine concatenate append audio joiner clips', { app: true }),
  T('video', 'muteVideo', 'Take the sound off a video', 'The same video with no sound track.', 'mute remove audio silent', { app: true }),
  T('video', 'videoGif', 'Make a GIF', 'A few seconds of a video as an animated GIF, with good colours.', 'gif animation meme', { app: true }),
  T('video', 'videoFrames', 'Save frames from a video', 'A picture every few seconds, as JPG or PNG, into a folder.', 'frames screenshots stills thumbnails images', { app: true }),
  T('video', 'contactSheet', 'A sheet of stills', 'Stills from all through a video in one picture, in a grid.', 'contact sheet thumbnails stills grid preview mosaic storyboard', { app: true }),
  T('video', 'subsFile', 'Write subtitles to a file', 'A film\'s words written out as an .srt by whisper.cpp on this computer.', 'subtitles srt captions transcribe whisper speech text generator', { app: true }),
  T('video', 'mediaInfo', 'What is in a media file', 'Its length, picture size, frame rate and codecs.', 'info probe codec details mediainfo', { app: true }),
  T('video', 'screenRecord', 'Record the screen', 'A screen or a window, with the computer\'s sound, saved as WebM.', 'screen recorder capture record desktop window', { app: true }),
  T('video', 'webcam', 'Camera photo and video', 'A photo or a video from a camera, with a countdown if you like.', 'webcam camera photo selfie picture video record'),
  // sound
  T('sound', 'extractAudio', 'Take the sound out of a video', 'The sound as MP3, M4A, Opus, FLAC or WAV.', 'audio extractor extract mp3 rip soundtrack', { app: true }),
  T('sound', 'convertAudio', 'Convert a song', 'Another format, bitrate or sample rate, or mono.', 'audio converter mp3 m4a aac opus flac wav ogg bitrate', { app: true }),
  T('sound', 'trimAudio', 'Trim a song', 'Cut the start and end off, with a fade in and out if you like.', 'audio trimmer cut fade ringtone', { app: true }),
  T('sound', 'changeSong', 'Change a song', 'Its speed, key, tempo or volume, or the whole song backwards.', 'speed pitch key tempo bpm volume louder reverse backwards nightcore slowed transpose semitone', { app: true }),
  T('sound', 'removeSilence', 'Take out the silences', 'The long quiet stretches of a recording or a talk, cut out.', 'silence remover gaps pauses quiet dead air jump cut podcast', { app: true }),
  T('sound', 'normalizeAudio', 'Even out the loudness', 'Brings a song or a recording to -16 LUFS, where podcasts sit.', 'normalise normalize loudness volume loudnorm', { app: true }),
  T('sound', 'voiceRecord', 'Record your voice', 'From a microphone, with a level meter, saved as WebM or WAV.', 'voice recorder microphone mic record dictaphone memo audio', { mod: 'sound' }),
  T('sound', 'waveform', 'Picture of a waveform', 'A song or recording drawn as a waveform, saved as PNG.', 'waveform audio picture png visual'),
  T('sound', 'spectrogram', 'Picture of the frequencies', 'A song drawn as its frequencies over time (a spectrogram), saved as PNG.', 'spectrogram spectrum frequencies fft analyser picture png', { mod: 'sound' }),
  T('sound', 'metronome', 'Metronome', 'A steady beat at the tempo you set, with an accent on the one.', 'metronome bpm tempo beat click tap practice', { mod: 'sound' }),
  T('sound', 'tone', 'Make a tone', 'A sine, square or saw tone, noise or a sweep, saved as WAV.', 'tone generator sine square noise sweep test signal wav frequency'),
  T('sound', 'binaural', 'Binaural beats', 'A tone in each ear a few hertz apart, for headphones, saved as WAV.', 'binaural beats headphones tone frequency stereo', { mod: 'sound' }),
  T('sound', 'phoneTones', 'Phone tones', 'The keypad\'s tones (DTMF) for a number, and dial, ringing and busy tones.', 'dtmf phone keypad dial tone ringing busy telephone touch tone', { mod: 'sound' }),
  // images: drawn in the page
  T('images', 'imageConvert', 'Convert and compress images', 'Many at once, to WebP, JPG or PNG, no wider than you say.', 'image compress convert webp jpg png batch resize shrink'),
  T('images', 'imageResize', 'Resize an image', 'To exact pixels, or a percentage, keeping its shape or not.', 'resize scale dimensions pixels'),
  T('images', 'imageCrop', 'Crop, turn and flip', 'Cut to a shape (square, 16:9, 4:5...) and turn or flip it.', 'crop rotate flip square aspect'),
  T('images', 'imageAdjust', 'Adjust a photo', 'Brightness, contrast, saturation, warmth and blur.', 'photo editor brightness contrast saturation filter edit'),
  T('images', 'imageExif', 'Take the details out of photos', 'The place, camera and date stored in a photo, removed. The picture is untouched.', 'exif remover metadata gps location privacy strip'),
  T('images', 'imageSocial', 'Fit to a social size', 'An Instagram post or story, a YouTube thumbnail or banner, an X header, a link preview.', 'social instagram youtube thumbnail banner og image twitter x header linkedin post story facebook cover'),
  T('images', 'imageColours', 'Colours in an image', 'The main colours of a picture, to copy.', 'palette extract colours dominant'),
  T('images', 'gifMake', 'GIF from pictures', 'Pictures one after another as an animated GIF.', 'gif maker animation slideshow pictures images animated', { mod: 'gif' }),
  T('images', 'gifFrames', 'Pictures from a GIF', 'Each frame of an animated GIF as a PNG or JPG.', 'gif frames split extract animation pictures', { mod: 'gif' }),
  T('images', 'photoFilters', 'Photo filters', 'Grey, sepia, duotone, posterise, vignette, film grain, sharpen and more, one on another.', 'filter grayscale greyscale black white sepia invert negative duotone posterize posterise threshold colorize colourise tint vignette grain noise sharpen gamma hue solarize solarise', { mod: 'photo' }),
  T('images', 'artEffects', 'Art effects', 'A pencil sketch, halftone dots, emboss, edges or pixel art.', 'sketch pencil drawing halftone dots comic emboss edges outline edge detection pixel art pixelate 8bit retro', { mod: 'photo' }),
  T('images', 'asciiArt', 'ASCII art', 'A picture in letters and signs, as text or as a picture.', 'ascii text art characters letters terminal', { mod: 'photo' }),
  T('images', 'hideParts', 'Hide parts of a picture', 'Faces, names or number plates under a blur, big pixels or a black box.', 'blur pixelate censor redact hide face privacy number plate mosaic', { mod: 'photo' }),
  T('images', 'cutBackground', 'Take a plain background off', 'White, one colour, a green screen, or the paper behind a signature, made see-through.', 'remove background transparent cut out green screen chroma key signature white background png', { mod: 'photo' }),
  T('images', 'colourBlind', 'As colour blind eyes see it', 'A picture or a chart as people with each kind of colour blindness see it.', 'color blind colour blindness simulator protanopia deuteranopia tritanopia accessibility a11y', { mod: 'photo' }),
  T('images', 'photoDetails', 'All of a photo\'s details', 'The camera, the settings, the date and the place a photo keeps, all shown.', 'exif viewer metadata camera lens iso aperture shutter gps location reader details', { mod: 'photo' }),
  T('images', 'memeText', 'Words on a picture', 'A meme with words at the top and the bottom, or a caption on a band.', 'meme text caption words generator top bottom impact', { mod: 'picture' }),
  T('images', 'watermark', 'Watermark pictures', 'Your name or a logo on many pictures at once, in a corner or all over.', 'watermark logo copyright stamp batch protect', { mod: 'picture' }),
  T('images', 'borders', 'Borders and round corners', 'A border, round corners, an instant-photo frame, or a circle for a profile picture.', 'border frame padding round corners rounded circle avatar profile picture polaroid shadow', { mod: 'picture' }),
  T('images', 'imageJoin', 'Join pictures', 'Side by side, or one under another for a long screenshot.', 'join merge combine stitch side by side vertical long screenshot collage', { mod: 'picture' }),
  T('images', 'imageTiles', 'Cut a picture into tiles', 'A grid for posts, or a wide picture in three.', 'split tiles grid slice cut instagram grid carousel panorama', { mod: 'picture' }),
  T('images', 'picSheet', 'A sheet of pictures', 'Many pictures on one, in rows, with their names if you like.', 'contact sheet grid collage thumbnails overview many', { mod: 'picture' }),
  T('images', 'imageCompare', 'Compare two pictures', 'Before and after with a slider, side by side, or what changed lit up.', 'compare before after slider diff difference side by side', { mod: 'picture' }),
  T('images', 'screenFrame', 'A screenshot in a frame', 'In a browser, a Mac or Windows window, a phone or a laptop.', 'mockup screenshot frame browser window mac windows phone laptop device beautify', { mod: 'picture' }),
  T('images', 'iconMaker', 'Icons and favicons', 'A favicon and the icons a site or an app needs, as ICO and PNG.', 'favicon ico icon app icon apple touch manifest sizes generator', { mod: 'picture' }),
  T('images', 'svgTidy', 'Tidy an SVG', 'Editors\' leftovers taken out, numbers shortened, and what it holds shown.', 'svg optimize optimise minify clean viewer inspect', { mod: 'picture' }),
  T('images', 'svgToPng', 'SVG to PNG', 'At any size, with or without a background.', 'svg png convert rasterize export', { mod: 'picture' }),
  T('images', 'batchTurn', 'Turn or crop many pictures', 'Many pictures turned, flipped or cut to one shape at once.', 'batch rotate turn flip crop many bulk aspect', { mod: 'picture' }),
  // PDF
  T('pdf', 'pdfMerge', 'Merge PDFs', 'Several PDFs into one, in the order you set.', 'merge combine join pdf'),
  T('pdf', 'pdfSplit', 'Split a PDF', 'Pages or ranges into their own files.', 'split extract pages pdf'),
  T('pdf', 'pdfCompress', 'Make a PDF lighter', 'Its details stripped and its insides packed. Pictures stay as they are.', 'compress pdf smaller optimize metadata'),
  T('pdf', 'pdfRotate', 'Turn PDF pages', 'Some pages or all, a quarter turn at a time.', 'rotate pdf pages'),
  T('pdf', 'pdfText', 'PDF to text', 'The words of a PDF, to copy or save.', 'pdf text extract words'),
  T('pdf', 'pdfImages', 'Pictures to PDF', 'Images into a PDF, a page each.', 'images to pdf jpg png scan'),
  T('pdf', 'pdfPages', 'PDF pages to pictures', 'Each page as a PNG or JPG.', 'pdf to image png jpg render'),
  // files
  T('files', 'hash', 'Checksums', 'SHA-256, SHA-1, SHA-512 and MD5 of a file or text, and a check against one you have.', 'hash checksum sha256 sha1 md5 verify file text'),
  T('files', 'zipMake', 'Make a ZIP', 'Files packed into one .zip.', 'zip archive compress pack'),
  T('files', 'zipOpen', 'Open a ZIP', 'See what is inside and save files out.', 'unzip extract archive open'),
  T('files', 'encrypt', 'Lock a file with a password', 'AES-256 with a password you choose, and unlocking it again.', 'encrypt decrypt aes password secure lock'),
  T('files', 'fileInfo', 'What kind of file is it', 'Found from its first bytes, whatever its name says.', 'file inspector type magic mime signature'),
  T('files', 'hex', 'Look inside a file', 'Its bytes in hexadecimal, beside the text they make.', 'hex viewer bytes binary dump'),
  // text and code
  T('text', 'json', 'JSON', 'Tidy, check and shrink JSON, or turn it into YAML or CSV.', 'json format validate pretty minify yaml csv'),
  T('text', 'csvJson', 'CSV and JSON', 'A table of values to JSON, and JSON back to a table.', 'csv json convert table spreadsheet'),
  T('text', 'yamlJson', 'YAML and JSON', 'One to the other, either way.', 'yaml yml json convert'),
  T('text', 'regex', 'Test a regular expression', 'Matches and groups shown as you type.', 'regex regexp regular expression test match'),
  T('text', 'diff', 'Compare two texts', 'What was added and taken away, line by line.', 'diff compare difference changes'),
  T('text', 'base64', 'Base64', 'Text or a file to Base64, and back.', 'base64 encode decode data url'),
  T('text', 'url', 'Web addresses', 'Encode and decode, and an address in its parts.', 'url encode decode query parse'),
  T('text', 'jwt', 'Read a JWT', 'Its header and claims, and when it runs out.', 'jwt token decode claims auth'),
  T('text', 'uuid', 'UUIDs', 'New random IDs, as many as you need.', 'uuid guid id random v4'),
  T('text', 'words', 'Count words', 'Words, characters, sentences, bytes and reading time.', 'word counter characters count reading time'),
  T('text', 'textCase', 'Change case', 'UPPER, lower, Title, Sentence, camelCase, snake_case, kebab-case.', 'case converter upper lower title camel snake'),
  T('text', 'textClean', 'Tidy text', 'Spaces, blank lines, sorting, repeats and line breaks.', 'clean text trim sort unique duplicates whitespace'),
  T('text', 'markdown', 'Markdown preview', 'Markdown shown as it reads, and as HTML.', 'markdown preview html md'),
  T('text', 'sql', 'Tidy SQL', 'A query laid out on lines, keywords in capitals.', 'sql format beautify query'),
  T('text', 'cron', 'Read a cron line', 'What a schedule says in words, and when it runs next.', 'cron crontab schedule expression'),
  T('text', 'unixTime', 'Unix time', 'Seconds since 1970 to a date, and back.', 'unix timestamp epoch date time'),
  T('text', 'bases', 'Number bases', 'Binary, octal, decimal and hexadecimal.', 'binary hex octal decimal base convert'),
  T('text', 'curl', 'Make a cURL command', 'From a method, an address, headers and a body.', 'curl http request command api'),
  // colour
  T('colour', 'colour', 'Colour converter', 'HEX, RGB, HSL and OKLCH, from a picker or typed.', 'color colour converter hex rgb hsl oklch picker'),
  T('colour', 'contrast', 'Contrast checker', 'Whether text is easy to read on a background (WCAG).', 'contrast wcag accessibility a11y readable'),
  T('colour', 'palette', 'Palette maker', 'Colours that go with one you pick.', 'palette harmony scheme complementary'),
  T('colour', 'gradient', 'Gradient maker', 'Linear, radial or conic, as CSS or a PNG.', 'gradient css background png'),
  // make
  T('make', 'qr', 'QR code', 'For a link, some text or a Wi-Fi network, as PNG or SVG.', 'qr code generator wifi link'),
  T('make', 'barcode', 'Barcode', 'Code 128 for text and numbers, as PNG or SVG.', 'barcode code128 generator'),
  T('make', 'password', 'Passwords', 'Strong passwords, passphrases and keys, made on this computer.', 'password generator passphrase key random secure'),
  T('make', 'totp', 'Two-factor codes', 'The six-digit codes for a secret, as an authenticator app shows them.', 'totp 2fa otp authenticator two factor code'),
  // numbers
  T('numbers', 'units', 'Unit converter', 'Length, weight, temperature, volume, area, speed, data and time.', 'unit converter metric imperial length weight temperature'),
  T('numbers', 'percent', 'Percentages', 'What is x% of y, x as a % of y, and the change between two.', 'percent percentage change increase'),
  T('numbers', 'loan', 'Loan calculator', 'The monthly payment and what it costs in all.', 'loan mortgage interest payment calculator'),
  T('numbers', 'margin', 'Profit margin', 'Margin and markup from a cost and a price.', 'profit margin markup price cost'),
  T('numbers', 'roas', 'Return on ad spend', 'What each euro spent on ads brought back.', 'roas advertising return spend revenue'),
  T('numbers', 'dates', 'Between two dates', 'Days, weeks and months between, and a date some days on.', 'date difference days between age add days'),
  T('numbers', 'cidr', 'Subnet calculator', 'A network and its range from a CIDR like 192.168.1.0/24.', 'cidr subnet ip network mask calculator'),
];

/** The tools a search finds, best first: names, then what they do, then their words. */
export function find (q, list = TOOLS) {
  q = String(q || '').trim().toLowerCase();
  if (!q) return list;
  const words = q.split(/\s+/);
  const score = t => {
    const n = t.name.toLowerCase(), b = t.blurb.toLowerCase(), k = t.keys.toLowerCase();
    let s = 0;
    for (const w of words) { if (n.includes(w)) s += 3; else if (k.split(' ').some(x => x.startsWith(w))) s += 2; else if (b.includes(w)) s += 1; else return 0; }
    return s;
  };
  return list.map(t => [t, score(t)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).map(x => x[0]);
}
