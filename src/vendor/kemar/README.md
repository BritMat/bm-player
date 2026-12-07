# The head for headphone surround

`kemar-7.1.wav` is eight loudspeakers around a head (front left and right at
30 degrees, the centre, the LFE, the sides at 100 and the backs at 145), each
as the two ears hear it, for FFmpeg's headphone filter. BM Player uses it for
headphone surround on 5.1 and 7.1 films.

The measurements are MIT's KEMAR dummy head:

> HRTF Measurements of a KEMAR Dummy-Head Microphone. Bill Gardner and Keith
> Martin, MIT Media Lab, 1994. This data is Copyright 1994 by the MIT Media
> Laboratory. It is provided free with no restrictions on use, provided the
> authors are cited when the data is used in any research or commercial
> application.

They were read from the tables of Aristotel Digenis's MIT HRTF C Library
(MIT licence), as libspatialaudio carries them, and made into this file by
`tools/hrtf/build-hrir.py`, which also takes out the dummy head's own ear
colour (diffuse-field equalisation). See that script for how.
