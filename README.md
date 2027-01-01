# Drawer Generator

A browser-based 3D configurator for modular drawer cabinets. Design a drawer (or a whole cabinet of drawers), pick handles, textures, colors and a base, see it live in 3D, and export print-ready files for a 3D printer such as a Bambu Lab.

**Live app:** https://gonzamandarino.github.io/generador-de-cajones/

No install, no account and no server: everything runs in your browser.

## Features

- **Two modes**
  - *Single drawer*: body, front and handle as separate parts.
  - *Full cabinet*: an outer frame with a grid of openable drawers (1–4 columns, 1–6 rows).
- **Drawer size**: width, depth, height, wall, bottom and front thickness, front overhang and an optional inner divider.
- **Glue-free front**: the front is a separate part that slides onto two dovetail rails on the body and clicks into place with a small locking bump. The rails' width and height are adjustable, and setting the height to 0 gives a flat front that you glue on instead.
- **11 handles**: none, horizontal bar, vertical bar, knob, two knobs, arch, cup, top tab, round finger pull, top-edge notch and cord hole. Each one has a size and projection slider.
- **10 front textures**: smooth, vertical ribs, horizontal ribs, grid, dots, diamonds, hexagons, diagonals, waves and bricks, with adjustable relief depth and spacing.
- **Guide rails**: 0–3 rails per drawer opening, with matching grooves under the drawer.
- **Modular connection**: a tongue-and-groove joint with a rear stop and a small locking bump, so identical cabinets can be stacked or placed side by side.
- **6 bases**: none, plinth, round or square legs, straight or tapered.
- **Colors**: one per part (cabinet, base, body, front, handle).
- **Visual pickers**: handles, textures, connections and bases are carousels of 3D thumbnails instead of dropdowns.
- **Preview tools**: open-drawers slider, exploded view, several modules side by side or stacked, a random "Surprise me" button and a warning when the cabinet does not fit your print bed (180, 256 or 350 mm).

## Exporting

| Output | What you get |
| --- | --- |
| **3MF with color** | One file with every part laid out on the bed in print orientation, and one filament assigned to each distinct color. |
| **STL per part** | Cabinet frame, base / legs, body, front, handle, or the three drawer parts at once. "Orient each part for printing" lays each part flat. |

Parts are exported in millimeters. Drawers are printed once per drawer; the cabinet and the base are printed separately.

## Printing notes

- Guide rails, tongues and grooves all run along the print axis, so they print without supports when the front faces up.
- The default drawer clearance is 0.4 mm per side and the tongue/groove clearance is 0.2 mm. If parts bind or wobble on your printer, adjust those two sliders first.
- A single AMS holds 4 filaments. The 3MF can contain up to 5 distinct colors (cabinet, base, body, front, handle); reuse a color if you have 4 slots.
- The base has to be glued or screwed under the cabinet.

## Status and limitations

This is a personal project and it is still being tested.

- The geometry is checked by volume comparisons and interference checks in code, but **nothing has been test-printed yet**. Clearances and the locking bump may need tuning.
- The 3MF file follows Bambu Studio's layout, but **it has not been verified to open with colors in Bambu Studio** yet. If the colors do not show up, assign them by hand and please report it.
- Some meshes have T-junctions from the boolean operations. Volumes are correct and slicers normally repair them.
- The front's slide-lock has not been test-printed: the 0.2 mm clearance and the 0.4 mm bump may need tuning. The front slides in from the top, so it can also be lifted off.
- Handles are separate parts that you glue to the front. Some of them (arch, cup) have overhangs.

## Run it locally

You need a static file server. With Python installed:

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

Then open http://127.0.0.1:8765/. The app uses ES modules, so opening `index.html` directly from the disk does not work.

The dependencies (`three`, `three-bvh-csg`, `three-mesh-bvh`) are committed in `node_modules/`, so there is no build step.

## Publish your own copy

It is a plain static site. On GitHub: push this folder to a repository, then go to **Settings → Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`. The `.nojekyll` file is already included.

## How it works

- **Three.js** renders the scene.
- **three-bvh-csg** does the boolean operations (textures, holes, rails, tongues and grooves).
- **fflate** zips the 3MF package, which is written by hand in Bambu Studio's object and filament-color layout.
- Axes: X is width, Y is depth (the front face is at Y = 0) and Z is height.

All the logic is in `main.js` and the layout and styles are in `index.html`.

## MakerLab / OpenSCAD version

The same generator also exists as a single OpenSCAD file, `cajonera.scad`, written for MakerWorld's Parametric Model Maker. It is not part of this repository, because MakerLab's interface is generated automatically from the file's parameters and is much simpler than this app.
