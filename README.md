# Card Foundry

A card template designer, live at **https://cardcreator.volbeat.vip**.

Draw boxes on a blank card, give each one a job (text, image or shape), save it as a
template, then fill in cards from it. Exports single PNGs at 300 dpi, a ZIP of every
card, or a print-ready PDF sheet with crop marks.

## Layouts

A template can have several layouts: the same boxes and fields, with a different look.
In Design, add one under **Layouts**, then change colours, fonts, positions, fixed text or
pictures, or hide boxes; only cards using that layout change. Each card picks its layout in
Cards mode, or from a `Layout` column when importing rows.

## See-through boxes

Any box can fade: top to bottom, bottom to top, left to right, right to left, a solid band
with fading edges, or a solid centre fading outward. Set how faint the far end gets and
where the fade starts and stops. **Frosted glass** blurs the art behind the box. Text always
stays solid; an image box's picture fades with it.

## Character — Full Art v2

Two art layers: a **Background** that belongs to the layout (each colour has its own, so
every card sharing a layout shares it), and a per-card **Character** cut-out (a transparent
PNG) whose box is larger than the background, so the figure can break past its edges while
staying behind the rules panel and text. Backgrounds live in `images/backgrounds/`.

## Character — Full Art v3

The art runs behind the rules down to a white stats strip. A dark frosted panel fades up
into the art behind white rules text; the name has a white outline so a character's head can
pass behind it. Every layout shares one background, a dark grey gradient with an angled shimmer (`images/backgrounds/bg-shimmer-dark.jpg`); the type line colour marks the archetype.

Text boxes can have a **shadow**, **outline** or **glow** (Text style → Effect).

## Tint and move pictures per card

On an image box, Design → *In Cards mode* has two options. **Each card can tint this
picture** adds a Tint colour and strength to every card's form (the template picks the tint
style: Soft, Colour, Rich, Dark or Light). **Each card can move and resize this picture**
lets you drag the picture on the card and scroll over it to resize, with a Size slider and
Reset in the form. Full Art v3 has both: the background tints, the character moves.

## Two-colour cards

Pick a **Blend into** layout on a card (next to Layout) and the card fades from its first
layout's colours into the second's, left to right, like a multicolour card. Where the fade
happens is set per template (Design, with nothing selected: *Two-colour cards*). When
importing rows, a Layout cell of `Mind/Power` makes a blend.

## Card types

Character — Full Art v3 plus, in the same style: **Armament**, **Suit**, **Transformation**
(black border and a type badge, with Strength/Health), **Event** (stone cost at the top right,
no stats), and landscape **Objective**, **Team** and **Location**. All share the six colour
layouts, a tintable background and a movable art box.

## Where things are saved

Everything you make is saved in your own browser (IndexedDB), pictures included.
Nothing is uploaded anywhere. Use **Export → Back up templates and cards** to keep a copy or to
move your work to another computer or browser.

On a browser's first visit the app loads `library.json`: the starting templates, cards
and symbols. Its pictures are in `images/`. To change what new visitors start with,
export a backup from the app, replace `library.json` with it, and commit. (Pictures in a
backup are embedded in the file, so you don't need to update `images/`.)

## Files

| File | What it is |
| --- | --- |
| `index.html` | Page layout and styles |
| `render.js` | Card drawing engine: rich text, symbols, images |
| `app.js` | The editor |
| `library.json` | Starting library for new visitors |
| `images/` | Symbol pictures used by `library.json` |
| `CNAME` | The custom domain for GitHub Pages |

## Text formatting cheatsheet

`**bold**` · `*italic*` · `__underline__` · `~~strike~~` · `[size=12]…[/size]` ·
`[font=Cinzel]…[/font]` · `[color=#d23a3a]…[/color]` · `[caps]…[/caps]` ·
`# heading` · `> flavour line` · `- bullet` · `---` (rule) ·
`[center]` / `[right]` / `[justify]` at the start of a line ·
`{-}` em dash · `{Soul}` symbol · `{2}` number pip · `{{name}}` another field's value
