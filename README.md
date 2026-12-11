HASTILY VIBE CODED SPOT SOLUTION. DO NOT TRUST.

# Proxy sheet editor

A small web app that edits printable proxy sheets (PDF). It runs in the browser. The PDF stays on your computer.

**Use it here: https://pixelbandito.github.io/proxy-markers/**

## Run it on your computer


```
npm install --ignore-scripts
npm start
```

Open http://localhost:5173. Run the tests with `npm test`.

## What you can do

- **Watermark.** Put the same text or image on every card. Choose a blend mode, for example Screen for a white logo on black.
- **Border color.** Recolor the black bleed and border of every card. The app finds the border of each card. You can also set one size for all cards.
- **Rotate.** Turn the sheet until the cards are upright. Do this first. Rotation changes the view only; the downloaded PDF keeps its page orientation.

## Refresh

The browser keeps your work, so a refresh does not lose it:

- the PDF and the watermark image (in IndexedDB),
- the watermark and border settings, the page, and the rotation (in localStorage).

The app keeps one PDF at a time. "Close PDF" removes it from the browser.

## Put it on a static host

The app has no backend. Publish these files as they are: `index.html`, `styles.css`, `src/`, `vendor/`. There is no build step. On GitHub Pages, publish from the root of the branch.

`vendor/` holds a copy of pdf-lib. After you update pdf-lib, run `npm run vendor`.

## How it keeps the quality

The app does not re-encode the cards. The download contains the original card images, byte for byte. Each edit is a new layer that the PDF draws on top:

- the border is a vector shape,
- the watermark is one image that every card reuses.

## Which PDFs work

Sheets where each card is one image on the page, such as the files that proxxied makes. The app treats the most common image size as "card". JPEG cards and plain 8-bit RGB or gray images show in the preview. Other image formats show as gray boxes, but the download still keeps them.

## Limits

- The border fill covers the green corner marks that are part of each card image. The app can draw new corner marks in their place.
- The app cannot see the bottom edge of the content area, because the black band under the text box joins the bleed. It uses the top border width for the bottom.
- Watermark text becomes an image about 2400 px wide. It is not vector text.
- Blend modes depend on the program that prints the PDF. Normal with a transparent PNG is the safest for print.

## Dependency

One: [pdf-lib](https://github.com/Hopding/pdf-lib) 1.17.1, the library that made the sample sheets. The server and the tests use only Node. The browser loads the copy in `vendor/`.
